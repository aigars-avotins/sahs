import { ANNOUNCEMENT_KINDS, announcements, toSend } from "../chess/alerts";
import { isNight } from "../chess/parse";
import type { SqlLike } from "../chess/sql-store";
import type { Dossier } from "../chess/types";
import { LASTING_TTL, PUSH_TTL, createVapidKeys, fromBase64Url, sendPush, type PushTarget, type VapidKeys } from "./webpush";

/**
 * The push services of browsers with Web Push. Any other address is refused: the Worker POSTs to
 * every stored endpoint, so it must never be a way to make it call somewhere else.
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];
export const MAX_SUBSCRIPTIONS = 100;
/** New subscriptions per hour for everyone together: the page is public. */
export const SUBSCRIBE_RATE = 30;
/** A send answered with these means the subscription is gone or not ours any more. */
const GONE = new Set([400, 403, 404, 410]);

/** A browser's PushSubscription JSON, checked; null when anything is off. */
export function parseSubscription(input: unknown): PushTarget | null {
  if (!input || typeof input !== "object") return null;
  const { endpoint, keys } = input as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== "string" || endpoint.length > 1024 || typeof keys?.p256dh !== "string" || typeof keys.auth !== "string") return null;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.username || url.password || url.port || !PUSH_HOSTS.some((host) => host.test(url.hostname))) return null;
    const p256dh = fromBase64Url(keys.p256dh);
    const auth = fromBase64Url(keys.auth);
    if (p256dh.length !== 65 || p256dh[0] !== 4 || auth.length !== 16) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

/**
 * Pairing, result and day-summary notifications for phones whose page is closed. Lives in the Durable Object next to the
 * source cache (same SQLite): every refresh hands it the new dossier, and each pairing not seen
 * before goes to every subscription once.
 */
export class PushCenter {
  constructor(
    private sql: SqlLike,
    // Native Workers fetch requires the global receiver.
    private fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init),
    private now = Date.now,
  ) {
    sql.exec("CREATE TABLE IF NOT EXISTS push_subscription (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS push_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    // 1: this phone wants only the next pairing, not results and day summaries. Added later.
    const columns = sql.exec("PRAGMA table_info(push_subscription)").toArray().map((row) => String(row.name));
    if (!columns.includes("only_pairings")) sql.exec("ALTER TABLE push_subscription ADD COLUMN only_pairings INTEGER NOT NULL DEFAULT 0");
  }

  private meta<T>(key: string): T | undefined {
    const row = this.sql.exec("SELECT value FROM push_meta WHERE key = ?", key).toArray()[0];
    return row ? (JSON.parse(String(row.value)) as T) : undefined;
  }

  private setMeta(key: string, value: unknown) {
    this.sql.exec("INSERT INTO push_meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, JSON.stringify(value));
  }

  /** Made once and kept: browsers subscribe against this key. */
  async keys(): Promise<VapidKeys> {
    const saved = this.meta<VapidKeys>("vapid");
    if (saved) return saved;
    const keys = await createVapidKeys();
    this.setMeta("vapid", keys);
    return keys;
  }

  async publicKey(): Promise<string> {
    return (await this.keys()).publicKey;
  }

  subscribe(input: unknown): "ok" | "invalid" | "busy" {
    const target = parseSubscription(input);
    if (!target) return "invalid";
    const known = this.sql.exec("SELECT endpoint FROM push_subscription WHERE endpoint = ?", target.endpoint).toArray().length > 0;
    if (!known) {
      // Full: refuse newcomers instead of dropping the oldest, so fake sign-ups cannot push out the
      // family's phones. Dead ones leave the list at the next send (404/410).
      if (this.count() >= MAX_SUBSCRIPTIONS) return "busy";
      const hour = Math.floor(this.now() / 3_600_000);
      const rate = this.meta<{ hour: number; count: number }>("rate");
      const count = rate?.hour === hour ? rate.count : 0;
      if (count >= SUBSCRIBE_RATE) return "busy";
      this.setMeta("rate", { hour, count: count + 1 });
    }
    // The page says what this phone wants; a renewal from the service worker does not know, so it
    // keeps what this or the replaced subscription had.
    const { only: said, previous } = input as { only?: unknown; previous?: unknown };
    const had = (endpoint: unknown) =>
      typeof endpoint === "string" ? this.sql.exec("SELECT only_pairings FROM push_subscription WHERE endpoint = ?", endpoint).toArray()[0]?.only_pairings : undefined;
    const only = said === "pairings" ? 1 : said === "all" ? 0 : Number(had(target.endpoint) ?? had(previous) ?? 0);
    this.sql.exec(
      "INSERT INTO push_subscription(endpoint, p256dh, auth, created, only_pairings) VALUES (?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, only_pairings = excluded.only_pairings",
      target.endpoint,
      target.p256dh,
      target.auth,
      this.now(),
      only,
    );
    return "ok";
  }

  unsubscribe(endpoint: string) {
    this.sql.exec("DELETE FROM push_subscription WHERE endpoint = ?", endpoint);
  }

  count(): number {
    return Number(this.sql.exec("SELECT COUNT(*) AS n FROM push_subscription").toArray()[0]?.n ?? 0);
  }

  /**
   * Sends every message (pairing, result, summary, morning note, new entry) this object has not
   * announced before. The first call only remembers what is already published, so nobody gets old news.
   */
  async announce(dossier: Dossier): Promise<{ fresh: number; sent: number }> {
    const messages = announcements(dossier);
    const current = messages.map((message) => message.key);
    const known = this.meta<string[]>("announced");
    if (known == null) {
      this.setMeta("announced", current);
      this.setMeta("kinds", [...ANNOUNCEMENT_KINDS]);
      return { fresh: 0, sent: 0 };
    }
    // A kind of message added by a later deploy starts like the first run did: what is already out
    // (every entered tournament, say) is remembered, not announced as news.
    const seeded = this.meta<string[]>("kinds") ?? ["pairing", "result", "day"];
    const quiet = new Set(messages.filter((message) => !seeded.includes(message.kind)).map((message) => message.key));
    // Every kind this deploy knows is recorded now, also one with no message yet: otherwise its
    // first real message (the first morning note, say) would be taken for an old one and kept back.
    if (ANNOUNCEMENT_KINDS.some((kind) => !seeded.includes(kind))) this.setMeta("kinds", [...new Set([...seeded, ...ANNOUNCEMENT_KINDS])]);
    // The morning note and a new entry can wait for the morning; they stay new until then.
    const held = new Set(isNight(this.now()) ? messages.filter((message) => message.kind === "morning" || message.kind === "entry").map((message) => message.key) : []);
    const fresh = current.filter((key) => !known.includes(key) && !quiet.has(key) && !held.has(key));
    if (quiet.size) this.setMeta("announced", [...known, ...[...quiet].filter((key) => !known.includes(key))].slice(-200));
    if (!fresh.length) return { fresh: 0, sent: 0 };
    // Remembered before sending: a failure halfway must not send the rest twice.
    this.setMeta("announced", [...(this.meta<string[]>("announced") ?? known), ...fresh].slice(-200));
    const targets = this.sql
      .exec("SELECT endpoint, p256dh, auth, only_pairings FROM push_subscription")
      .toArray()
      .map((row) => ({ endpoint: String(row.endpoint), p256dh: String(row.p256dh), auth: String(row.auth), onlyPairings: Number(row.only_pairings) === 1 }));
    if (!targets.length) return { fresh: fresh.length, sent: 0 };
    const keys = await this.keys();
    let sent = 0;
    const gone = new Set<string>();
    for (const message of toSend(messages.filter((item) => fresh.includes(item.key)))) {
      // Results and summaries keep their own tags: they must not replace the pairing still on screen.
      const payload = JSON.stringify({ title: message.title, body: message.body, tag: message.tag });
      const ttl = message.kind === "pairing" || message.kind === "result" ? PUSH_TTL : LASTING_TTL;
      for (const target of targets) {
        if (gone.has(target.endpoint) || (target.onlyPairings && message.kind !== "pairing")) continue;
        const status = await sendPush(target, payload, keys, this.fetcher, this.now(), ttl).catch(() => 0);
        if (GONE.has(status)) {
          this.unsubscribe(target.endpoint);
          gone.add(target.endpoint);
        } else if (status >= 200 && status < 300) sent += 1;
      }
    }
    console.log(JSON.stringify({ event: "push", pairings: fresh.length, subscriptions: targets.length, sent }));
    return { fresh: fresh.length, sent };
  }
}
