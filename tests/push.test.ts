import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { SqlLike } from "../src/lib/chess/sql-store";
import type { Dossier } from "../src/lib/chess/types";
import { MAX_SUBSCRIPTIONS, PushCenter, SUBSCRIBE_RATE, parseSubscription } from "../src/lib/push/center";
import { pushRoute, type PushStub } from "../src/lib/push/routes";
import { decrypt, dossier, sqlite } from "./helpers";
import { createVapidKeys, encryptPayload, fromBase64Url, sendPush, toBase64Url, vapidHeader } from "../src/lib/push/webpush";

const b64 = fromBase64Url;
const encoder = new TextEncoder();

async function ecdhPair(publicRaw: Uint8Array<ArrayBuffer>, privateD: string): Promise<CryptoKeyPair> {
  const jwk = { kty: "EC", crv: "P-256", x: toBase64Url(publicRaw.slice(1, 33)), y: toBase64Url(publicRaw.slice(33, 65)), d: privateD, ext: true };
  return {
    publicKey: await crypto.subtle.importKey("raw", publicRaw, { name: "ECDH", namedCurve: "P-256" }, true, []),
    privateKey: await crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]),
  };
}

test("message encryption matches the RFC 8291 example byte for byte", async () => {
  const server = await ecdhPair(
    b64("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"),
    "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  );
  const body = await encryptPayload(
    b64("V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24"),
    b64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
    b64("BTBZMqHH6r4Tts7J_aSIgg"),
    { salt: b64("DGv6ra1nlYgDCS1FRnbzlw"), serverKeys: server },
  );
  assert.equal(
    toBase64Url(body),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

test("VAPID header: ES256 token for the push service's origin, signed with the site's key", async () => {
  const keys = await createVapidKeys();
  const now = Date.UTC(2026, 11, 7, 12);
  const header = await vapidHeader("https://fcm.googleapis.com/fcm/send/abc", keys, now);
  const match = header.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/);
  assert.ok(match, header);
  const [, head, claims, signature, publicKey] = match;
  assert.equal(publicKey, keys.publicKey);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(b64(head))), { typ: "JWT", alg: "ES256" });
  assert.deepEqual(JSON.parse(new TextDecoder().decode(b64(claims))), { aud: "https://fcm.googleapis.com", exp: now / 1000 + 12 * 3600, sub: "https://saha.kalns.eu" });
  const verifier = await crypto.subtle.importKey("raw", b64(publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.equal(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifier, b64(signature), encoder.encode(`${head}.${claims}`)), true);
});

test("a sent message has the push headers and decrypts on the phone", async () => {
  const phone = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const target = { endpoint: "https://web.push.apple.com/QGx", p256dh: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", phone.publicKey))), auth: toBase64Url(auth) };
  let seen: { url: string; init: RequestInit } | null = null;
  const fetcher = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(null, { status: 201 });
  }) as unknown as typeof fetch;
  const status = await sendPush(target, '{"title":"Nākamā partija"}', await createVapidKeys(), fetcher);
  assert.equal(status, 201);
  assert.ok(seen);
  const { url, init } = seen as { url: string; init: RequestInit };
  assert.equal(url, target.endpoint);
  const headers = init.headers as Record<string, string>;
  assert.equal(headers["Content-Encoding"], "aes128gcm");
  assert.equal(headers.TTL, "3600");
  assert.equal(headers.Urgency, "high");
  assert.match(headers.Authorization, /^vapid t=/);
  assert.equal(await decrypt(init.body as Uint8Array<ArrayBuffer>, phone, auth), '{"title":"Nākamā partija"}');
});

/** 12:00 in Riga on the fixture's day: at night some messages wait for the morning. */
const noon = () => Date.parse("2026-10-24T09:00:00Z");

const KEY = toBase64Url(new Uint8Array([4, ...new Uint8Array(64).fill(7)]));
const AUTH = toBase64Url(new Uint8Array(16).fill(9));
const sub = (endpoint: string, keys: Record<string, unknown> = { p256dh: KEY, auth: AUTH }) => ({ endpoint, keys });

test("only real push services, with well-formed keys, are accepted", () => {
  for (const endpoint of ["https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/x", "https://wns2-db5p.notify.windows.com/w/?token=x"]) {
    assert.ok(parseSubscription(sub(endpoint)), endpoint);
  }
  for (const endpoint of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/x", "https://evil.example/x", "https://fcm.googleapis.com:8443/x", "https://user@fcm.googleapis.com/x", "https://127.0.0.1/x", "nonsense"]) {
    assert.equal(parseSubscription(sub(endpoint)), null, endpoint);
  }
  const fcm = "https://fcm.googleapis.com/fcm/send/x";
  assert.equal(parseSubscription(sub(fcm, { p256dh: KEY.slice(0, -4), auth: AUTH })), null, "short key");
  assert.equal(parseSubscription(sub(fcm, { p256dh: toBase64Url(new Uint8Array(65).fill(3)), auth: AUTH })), null, "not an uncompressed point");
  assert.equal(parseSubscription(sub(fcm, { p256dh: KEY, auth: "AAAA" })), null, "short auth");
  assert.equal(parseSubscription(sub(fcm, { p256dh: KEY + "!", auth: AUTH })), null, "not base64url");
  assert.equal(parseSubscription({ endpoint: fcm }), null);
  assert.equal(parseSubscription(null), null);
});

test("subscriptions: one key pair kept, a rate limit for new ones and a ceiling that keeps the first phones", async () => {
  const sql = sqlite();
  let now = Date.UTC(2026, 11, 7, 10);
  const center = new PushCenter(sql, fetch, () => now);
  const key = await center.publicKey();
  assert.equal(await new PushCenter(sql).publicKey(), key, "the same key after a restart");
  assert.equal(b64(key).length, 65);
  assert.equal(center.subscribe({ endpoint: "https://evil.example/x" }), "invalid");
  for (let index = 0; index < SUBSCRIBE_RATE; index += 1) assert.equal(center.subscribe(sub(`https://fcm.googleapis.com/fcm/send/${index}`)), "ok");
  assert.equal(center.subscribe(sub("https://fcm.googleapis.com/fcm/send/new")), "busy");
  assert.equal(center.subscribe(sub("https://fcm.googleapis.com/fcm/send/0")), "ok", "a known phone may always renew");
  now += 3_600_000;
  assert.equal(center.subscribe(sub("https://fcm.googleapis.com/fcm/send/new")), "ok", "next hour");
  for (let index = 0; center.count() < MAX_SUBSCRIPTIONS; index += 1) {
    now += 3_600_000;
    center.subscribe(sub(`https://fcm.googleapis.com/fcm/send/more-${index}`));
  }
  now += 3_600_000;
  assert.equal(center.subscribe(sub("https://fcm.googleapis.com/fcm/send/latest")), "busy", "full: a newcomer is refused");
  assert.equal(center.count(), MAX_SUBSCRIPTIONS);
  assert.equal(center.subscribe(sub("https://fcm.googleapis.com/fcm/send/0")), "ok", "the first phones are never pushed out");
  center.unsubscribe("https://fcm.googleapis.com/fcm/send/0");
  assert.equal(center.subscribe(sub("https://fcm.googleapis.com/fcm/send/latest")), "ok", "room again after one leaves");
});

const withPairing = (opponent: string | null) =>
  ({ today: "2026-10-24", tournaments: [{ id: "1466293", games: [], schedule: [], nextGame: opponent ? { round: 5, board: 7, color: "white", opponent } : null }] }) as unknown as Dossier;

test("each new pairing goes to every phone once; gone phones are removed", async () => {
  const sql = sqlite();
  const sent: string[] = [];
  const status = new Map([["https://fcm.googleapis.com/fcm/send/gone", 410]]);
  const fetcher = (async (url: string) => {
    sent.push(url);
    return new Response(null, { status: status.get(url) ?? 201 });
  }) as unknown as typeof fetch;
  const center = new PushCenter(sql, fetcher, noon);
  const phone = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const keys = { p256dh: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", phone.publicKey))), auth: AUTH };
  center.subscribe(sub("https://fcm.googleapis.com/fcm/send/live", keys));
  center.subscribe(sub("https://fcm.googleapis.com/fcm/send/gone", keys));
  assert.deepEqual(await center.announce(withPairing("Bērziņš, Jānis")), { fresh: 0, sent: 0 }, "the first run only remembers what is already out");
  assert.equal(sent.length, 0);
  assert.deepEqual(await center.announce(withPairing("Bērziņš, Jānis")), { fresh: 0, sent: 0 });
  assert.deepEqual(await center.announce(withPairing("Kalniņa, Anna")), { fresh: 1, sent: 1 });
  assert.deepEqual(sent.sort(), ["https://fcm.googleapis.com/fcm/send/gone", "https://fcm.googleapis.com/fcm/send/live"]);
  assert.equal(center.count(), 1, "410: the subscription is gone");
  assert.deepEqual(await center.announce(withPairing("Kalniņa, Anna")), { fresh: 0, sent: 0 }, "never twice");
  assert.deepEqual(await center.announce(withPairing(null)), { fresh: 0, sent: 0 });
});

test("push routes: own page only, small bodies, clear answers", async () => {
  const calls: string[] = [];
  const stub: PushStub = {
    pushKey: async () => "KEY",
    subscribe: async (input) => ((input as { endpoint?: string }).endpoint === "busy" ? "busy" : (input as { endpoint?: string }).endpoint === "bad" ? "invalid" : "ok"),
    unsubscribe: async (endpoint) => void calls.push(endpoint),
  };
  const site = "https://saha.kalns.eu";
  const call = (path: string, init: RequestInit = {}) => pushRoute(new Request(site + path, init), {}, () => stub);
  const post = (path: string, body: string, origin: string | null = site) =>
    call(path, { method: "POST", body, headers: origin ? { Origin: origin, "Content-Type": "application/json" } : { "Content-Type": "application/json" } });
  assert.equal(await call("/"), null);
  assert.equal((await pushRoute(new Request(site + "/push/key"), {}))!.status, 404, "no Durable Object (local Node run)");
  const key = (await call("/push/key"))!;
  assert.equal(key.status, 200);
  assert.equal(await key.text(), "KEY");
  assert.equal(key.headers.get("Cache-Control"), "no-store");
  assert.equal((await call("/push/key", { method: "POST" }))!.status, 405);
  assert.equal((await call("/push/subscribe"))!.status, 405);
  assert.equal((await post("/push/subscribe", '{"endpoint":"x"}', null))!.status, 403, "no Origin");
  assert.equal((await post("/push/subscribe", '{"endpoint":"x"}', "https://evil.example"))!.status, 403);
  assert.equal((await post("/push/subscribe", "{"))!.status, 400);
  assert.equal((await post("/push/subscribe", JSON.stringify({ endpoint: "x".repeat(5000) })))!.status, 400, "over 4 KB");
  assert.equal((await post("/push/subscribe", '{"endpoint":"bad"}'))!.status, 400);
  assert.equal((await post("/push/subscribe", '{"endpoint":"busy"}'))!.status, 429);
  assert.equal((await post("/push/subscribe", '{"endpoint":"ok"}'))!.status, 204);
  assert.equal((await post("/push/unsubscribe", '{"endpoint":"https://fcm.googleapis.com/x"}'))!.status, 204);
  assert.deepEqual(calls, ["https://fcm.googleapis.com/x"]);
  assert.equal((await call("/push/other"))!.status, 404);
});

test("a phone that wants only pairings gets no results; a subscription made before the choice existed gets all", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE push_subscription (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created INTEGER NOT NULL)");
  const sql: SqlLike = {
    exec(query, ...bindings) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) return { toArray: () => statement.all(...bindings) as Record<string, unknown>[] };
      statement.run(...bindings);
      return { toArray: () => [] };
    },
  };
  const phone = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const keys = { p256dh: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", phone.publicKey))), auth: AUTH };
  db.prepare("INSERT INTO push_subscription VALUES (?, ?, ?, ?)").run("https://fcm.googleapis.com/fcm/send/old", keys.p256dh, keys.auth, 1);
  const sent: string[] = [];
  const center = new PushCenter(sql, (async (url: string) => (sent.push(url), new Response(null, { status: 201 }))) as unknown as typeof fetch, noon);
  assert.equal(center.subscribe({ ...sub("https://fcm.googleapis.com/fcm/send/quiet", keys), only: "pairings" }), "ok");
  const day = dossier();
  const t = day.tournaments[0];
  Object.assign(t, { startDate: day.today, endDate: day.today, schedule: [], nextGame: null, awaitingPairing: true, roundsScheduled: 7 });
  t.games = [{ ...t.games[0], round: 1, score: null, result: "unknown", unplayed: undefined }];
  await center.announce(day);
  t.games = [{ ...t.games[0], score: 1, result: "win" }];
  t.nextGame = { round: 2, board: 3, color: "black", opponent: "Ozols, Pēteris", opponentTitle: "", opponentRating: null, opponentFed: "", opponentPoints: 1, url: "", startsAt: "" };
  assert.deepEqual(await center.announce(day), { fresh: 2, sent: 3 }, "result and pairing to the old phone, only the pairing to the quiet one");
  assert.deepEqual(sent.filter((url) => url.endsWith("/quiet")).length, 1);
});

test("new kinds of messages start quietly; a renewed subscription keeps the phone's choice", async () => {
  const sql = sqlite();
  const sent: string[] = [];
  const center = new PushCenter(sql, (async (url: string) => (sent.push(url), new Response(null, { status: 201 }))) as unknown as typeof fetch, noon);
  const phone = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const keys = { p256dh: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", phone.publicKey))), auth: AUTH };
  center.subscribe({ ...sub("https://fcm.googleapis.com/fcm/send/a", keys), only: "pairings" });
  center.subscribe({ ...sub("https://fcm.googleapis.com/fcm/send/b", keys), previous: "https://fcm.googleapis.com/fcm/send/a" });
  center.unsubscribe("https://fcm.googleapis.com/fcm/send/a");
  const row = sql.exec("SELECT only_pairings FROM push_subscription WHERE endpoint = ?", "https://fcm.googleapis.com/fcm/send/b").toArray()[0];
  assert.equal(Number(row.only_pairings), 1, "the renewal keeps 'only pairings'");
  center.subscribe({ ...sub("https://fcm.googleapis.com/fcm/send/b", keys), only: "all" });
  const d = dossier();
  const t = d.tournaments[0];
  Object.assign(t, { startDate: "2026-12-19", endDate: "2026-12-19" });
  // An older deploy knew only pairings, results and summaries: the entry already in the list is not news.
  sql.exec("INSERT INTO push_meta(key, value) VALUES ('announced', '[]')");
  assert.deepEqual(await center.announce(d), { fresh: 0, sent: 0 });
  const later = structuredClone(d);
  later.tournaments.push({ ...structuredClone(t), id: "777", name: "Jauns turnīrs" });
  assert.deepEqual(await center.announce(later), { fresh: 1, sent: 1 }, "a really new entry is sent");
  // The first morning note after a deploy that added it, with no morning message at deploy time.
  const morning = structuredClone(later);
  morning.tournaments = [{ ...structuredClone(t), id: "888", startDate: d.today, endDate: d.today, games: [], nextGame: null, schedule: [{ round: 1, date: d.today, time: "10:00" }] }];
  sql.exec("UPDATE push_meta SET value = ? WHERE key = 'kinds'", JSON.stringify(["pairing", "result", "day", "entry"]));
  assert.deepEqual(await center.announce(later), { fresh: 0, sent: 0 }, "no morning message at deploy time");
  const before = sent.length;
  const result = await center.announce(morning);
  assert.ok(result.fresh >= 1 && sent.length > before, "the first morning note is sent, not kept back");
});

test("at night the morning note and a new entry wait until 07:00; a pairing does not", async () => {
  const lifetimes: string[] = [];
  let now = Date.parse("2026-10-23T21:01:00Z"); // 00:01 in Riga on the 24th
  const center = new PushCenter(sqlite(), (async (_url: string, init: RequestInit) => (lifetimes.push(new Headers(init.headers).get("TTL")!), new Response(null, { status: 201 }))) as unknown as typeof fetch, () => now);
  const phone = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  center.subscribe(sub("https://fcm.googleapis.com/fcm/send/a", { p256dh: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", phone.publicKey))), auth: AUTH }));
  await center.announce({ today: "2026-10-23", tournaments: [] } as unknown as Dossier);
  const d = dossier();
  const t = d.tournaments[0];
  Object.assign(t, { startDate: d.today, endDate: d.today, games: [], nextGame: null, schedule: [{ round: 1, date: d.today, time: "10:00" }] });
  d.tournaments.push({ ...structuredClone(t), id: "777", startDate: "2026-11-07", endDate: "2026-11-07", schedule: [] });
  assert.deepEqual(await center.announce(d), { fresh: 0, sent: 0 }, "00:01: both wait");
  t.nextGame = { round: 1, board: 3, color: "black", opponent: "Ozols, Pēteris", opponentTitle: "", opponentRating: null, opponentFed: "", opponentPoints: 0, url: "", startsAt: "10:00", startsOn: d.today };
  assert.deepEqual(await center.announce(d), { fresh: 1, sent: 1 }, "the pairing goes out at once");
  now = Date.parse("2026-10-24T03:59:00Z");
  assert.deepEqual(await center.announce(d), { fresh: 0, sent: 0 }, "06:59");
  now = Date.parse("2026-10-24T04:00:00Z");
  assert.deepEqual(await center.announce(d), { fresh: 2, sent: 2 }, "07:00: the morning note and the entry");
  now += 600_000;
  assert.deepEqual(await center.announce(d), { fresh: 0, sent: 0 }, "once");
  assert.deepEqual(lifetimes, ["3600", "43200", "43200"], "a pairing lives an hour, the others half a day");
});
