import type { LoadResult } from "./types";
import { formatStamp, isNight, rigaInstant, rigaToday } from "./parse";
import { isChessResultsUrl } from "./source-url";
import { allRoundsDone } from "./progress";

export const MINUTE = 60_000;
/** The longest a failed page waits before it is asked for again. */
const RETRY_FAILED = 15 * MINUTE;
/** Running tournament: player card and pairing page at most this often, so a new pairing appears quickly. */
export const ACTIVE_TTL = 30_000;
/** First retry after a failure (doubling up to 15 min). */
export const RETRY_BASE = MINUTE;
/** Between tournaments: the player search (two requests) and everything due with it. A new entry shows within the hour. */
export const SEARCH_TTL = 60 * MINUTE;
export const HISTORY_TTL = 7 * 24 * 60 * MINUTE;
export const META_TTL = 24 * 60 * MINUTE;
export const REQUEST_GAP = 2_000;
/** Running tournament at night (Riga 23:00–07:00) or between game days: nothing is paired then. */
export const QUIET_TTL = 10 * MINUTE;
/** After Valters's last game, while other boards still play. */
export const PROVISIONAL_TTL = 3 * MINUTE;
/** For a few days after a tournament ends, late final results are rechecked this often. */
export const FINISH_TTL = 60 * MINUTE;
/** Days after the end date during which FINISH_TTL applies. */
export const FINISH_DAYS = 3;
/** Longest wait after a plain failure while a tournament runs; source refusals keep their own hold. */
export const LIVE_RETRY_MAX = 2 * MINUTE;
/**
 * Bump when the dossier shape or its derived numbers change: the saved snapshot is then
 * rebuilt on the next visit. The rebuild reuses cached source pages, so it costs no extra requests
 * for pages that are still fresh.
 */
export const POLICY = 10;

type Success = Extract<LoadResult, { ok: true }>;
export type CacheState = {
  version: 2;
  entries: Record<string, { at: number; value: unknown }>;
  snapshot?: Success;
  nextAllowedAt: number;
  nextRequestAt: number;
  failures: number;
  policy?: number;
  lastError?: string;
  retryAfterUntil?: number;
};
export interface StateStore {
  read(): Promise<CacheState | undefined>;
  write(state: CacheState): Promise<void>;
}
export interface SourceContext {
  /**
   * keepStale: a failed reload (other than a source refusal) returns the last good value instead of
   * throwing. optional: the caller does without the value. After such a failure the page is not asked
   * for again until the wait (its TTL, at most 15 min) is over.
   */
  memo<T>(key: string, ttl: number, load: () => Promise<T>, options?: { keepStale?: boolean; optional?: boolean }): Promise<T>;
  /** The cached value (fresh or not), without loading anything. */
  peek<T>(key: string): T | undefined;
  request(url: string, init?: RequestInit): Promise<Response>;
}
export class SourceError extends Error {
  constructor(message: string, public retryAfter = 0, public status = 0) { super(message); }
}

/**
 * The source asked us to back off (rate limit, block, human check). Such errors must always reach
 * the coordinator's guard; other source errors (a 404 on an optional page) may be handled locally.
 */
export function isRefusal(error: unknown): boolean {
  return error instanceof SourceError && (error.retryAfter > 0 || [403, 429, 503].includes(error.status));
}
type Dossier = Success["dossier"];

export function daysBefore(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

const isLive = (t: Dossier["tournaments"][number], today: string) => Boolean(t.endDate) && t.startDate <= today && t.endDate >= today;

/** Pairings of the day's first round appear shortly before it; checks every 30 s begin this early. */
const WARM_UP = 90 * MINUTE;

/** The wait while this tournament runs: short only when something can happen by its pairing and timetable. */
function liveInterval(t: Dossier["tournaments"][number], today: string, now: number): number {
  const rounds = t.schedule.filter((row) => row.date === today);
  // No game today: the pairing says another day, or the timetable has no round today (between the
  // weekends of a longer event, before the next round is paired).
  if (t.nextGame?.startsOn && t.nextGame.startsOn > today) return QUIET_TTL;
  if (!t.nextGame && t.schedule.length > 0 && !rounds.length) return QUIET_TTL;
  const scored = rounds.filter((row) => t.games.some((game) => game.round === row.round && game.score != null)).length;
  // The day's rounds all have a result; only the other boards of the last one may still play.
  if (scored > 0 && scored === rounds.length && t.nextGame?.startsOn !== today) return t.provisional ? PROVISIONAL_TTL : QUIET_TTL;
  const times = rounds.map((row) => rigaInstant(row.date, row.time)).filter((at): at is number => at != null);
  return !scored && times.length && now < Math.min(...times) - WARM_UP ? QUIET_TTL : ACTIVE_TTL;
}

/**
 * Something about the days ahead could not be read: the search for his tournaments, or the page of
 * one that is not over (a two-day event's start is only there). A tournament may be on unnoticed.
 */
export function incomplete(dossier: Dossier): boolean {
  return Boolean(dossier.searchFailed) || dossier.tournaments.some((t) => t.partial && t.endDate >= dossier.today);
}

/**
 * How long until the next source check. A running tournament is checked every 30 s, except at
 * night, on a day without a round (a weekend event between its days) and outside the day's rounds;
 * a tournament that just ended is checked hourly for late results; otherwise hourly too, for a new entry.
 */
export function refreshInterval(dossier: Dossier, now: number): number {
  const today = dossier.today;
  // A tournament whose last round has a result is finished, even on its end date.
  const live = dossier.tournaments.filter((t) => isLive(t, today) && !allRoundsDone(t));
  if (live.length) return isNight(now) ? QUIET_TTL : Math.min(...live.map((t) => liveInterval(t, today, now)));
  // Valters has finished but other boards still play: the final place follows within minutes.
  if (dossier.tournaments.some((t) => t.provisional)) return PROVISIONAL_TTL;
  // As soon as the failed page is due again, not in an hour.
  if (incomplete(dossier)) return RETRY_FAILED;
  const since = daysBefore(today, FINISH_DAYS);
  if (dossier.tournaments.some((t) => t.endDate && t.endDate <= today && t.endDate >= since)) return FINISH_TTL;
  return SEARCH_TTL;
}

export const emptyState = (): CacheState => ({ version: 2, entries: {}, nextAllowedAt: 0, nextRequestAt: 0, failures: 0 });

/** One coordinator per globally shared player, never one per visitor. */
export class SourceCoordinator {
  private pending: Promise<LoadResult> | null = null;
  constructor(
    private store: StateStore,
    // Native Workers fetch requires the global receiver, not this coordinator.
    private fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init),
    private now = Date.now,
    // The signal ends a wait early: an unfinished timer would keep the Durable Object
    // running (and billed) for the whole wait after the answer was already sent.
    private pause = (ms: number, signal?: AbortSignal) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
      }),
  ) {}

  /**
   * With `waitMs`, a refresh that takes longer than that answers with the last good
   * snapshot instead; the refresh itself keeps running and lands for the next visitor.
   * The first ever load (no snapshot yet) always waits.
   */
  load(job: (context: SourceContext) => Promise<Success>, waitMs = Infinity): Promise<LoadResult> {
    if (!this.pending) this.pending = this.run(job).finally(() => { this.pending = null; });
    if (!Number.isFinite(waitMs)) return this.pending;
    return this.waitOrSnapshot(this.pending, waitMs);
  }

  /** The running refresh's result; call only while `busy`. */
  settled(): Promise<LoadResult> {
    return this.pending ?? Promise.resolve({ ok: false, error: "Nav notiekošas atjaunošanas." });
  }

  /** True while a refresh is still running. */
  get busy(): boolean {
    return this.pending != null;
  }

  private async waitOrSnapshot(run: Promise<LoadResult>, waitMs: number): Promise<LoadResult> {
    const saved = await this.store.read();
    const snapshot = saved?.snapshot;
    if (!saved || !snapshot) return run;
    const done = new AbortController();
    void run.finally(() => done.abort());
    return Promise.race([run, this.pause(waitMs, done.signal).then(() => this.reply(saved, snapshot))]);
  }

  private reply(state: CacheState, snapshot: Success): Success {
    return { ...snapshot, dossier: { ...snapshot.dossier, today: rigaToday(new Date(this.now())), nextCheckAt: new Date(state.nextAllowedAt).toISOString() } };
  }

  private async run(job: (context: SourceContext) => Promise<Success>): Promise<LoadResult> {
    const saved = await this.store.read();
    const state = saved?.version === 2 ? saved : emptyState();
    if (state.policy !== POLICY) {
      // The saved dossier was built by older code: rebuild now, unless the source asked us to wait.
      if (!state.retryAfterUntil) state.nextAllowedAt = this.now();
      // The list of coming tournaments is cached for half a day: read it again with the new code now.
      if (state.entries["fed:LAT"]) state.entries["fed:LAT"].at = 0;
      state.policy = POLICY;
      await this.store.write(state);
    }
    const reply = (snapshot: Success): Success => this.reply(state, snapshot);
    if (this.now() < state.nextAllowedAt) {
      if (state.snapshot) return reply(state.snapshot);
      return { ok: false, error: state.lastError || "Iepriekšējā ielāde neizdevās. Tās iemesls vecajā versijā netika saglabāts.", nextCheckAt: new Date(state.nextAllowedAt).toISOString() };
    }
    // One log line per refresh (Workers Logs): what was asked of chess-results and how it went.
    const started = this.now();
    const trace = { requests: 0, failed: [] as string[] };
    const log = (fields: Record<string, unknown>) => console.log(JSON.stringify({ event: "refresh", ms: this.now() - started, requests: trace.requests, failed: trace.failed, ...fields }));
    // Persist before any network access: eviction/restart cannot reset the guard.
    state.nextAllowedAt = this.now() + ACTIVE_TTL;
    await this.store.write(state);
    const context: SourceContext = {
      peek: <T,>(key: string) => state.entries[key]?.value as T | undefined,
      memo: async <T,>(key: string, ttl: number, load: () => Promise<T>, options?: { keepStale?: boolean; optional?: boolean }): Promise<T> => {
        const cached = state.entries[key];
        if (cached && this.now() - cached.at < ttl) return cached.value as T;
        // A page that just failed is not asked for again on every 30 s check: it waits its own TTL,
        // at most 15 minutes, with the last good value meanwhile. A page the refresh cannot do
        // without is left to the coordinator's own retry (1 min and up).
        const failed = state.entries[`fail:${key}`];
        if (failed && ((options?.keepStale && cached) || options?.optional) && this.now() - failed.at < Math.min(ttl, RETRY_FAILED)) {
          if (options?.keepStale && cached) return cached.value as T;
          throw new SourceError(String(failed.value));
        }
        let value: T;
        try {
          value = await load(); // Validate before replacing the last good value.
        } catch (error) {
          // A refusal (429, captcha) must still abort the whole batch.
          if (isRefusal(error)) throw error;
          if (!(error as { retryNow?: boolean }).retryNow) state.entries[`fail:${key}`] = { at: this.now(), value: error instanceof Error ? error.message : String(error) };
          if (options?.keepStale && cached) return cached.value as T;
          throw error;
        }
        delete state.entries[`fail:${key}`];
        state.entries[key] = { at: this.now(), value };
        await this.store.write(state);
        return value;
      },
      request: async (url, init) => {
        const target = new URL(url);
        if (!isChessResultsUrl(target)) {
          throw new SourceError(`Avota novirzīšanas adrese nav atļauta: ${target.hostname}.`);
        }
        const wait = state.nextRequestAt - this.now();
        if (wait > 0) await this.pause(wait);
        state.nextRequestAt = this.now() + REQUEST_GAP;
        await this.store.write(state);
        trace.requests += 1;
        const response = await this.fetcher(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(20_000) });
        if (!response.ok && !(response.status >= 300 && response.status < 400)) {
          trace.failed.push(`${response.status} ${target.pathname}${target.search.replace(/&?lan=1/, "")}`);
          const raw = response.headers.get("retry-after");
          const seconds = raw ? Number(raw) : NaN;
          const delay = raw ? (Number.isFinite(seconds) ? seconds * 1000 : Date.parse(raw) - this.now()) : 0;
          throw new SourceError(`chess-results.com atbildēja ar kļūdu ${response.status}.`, Math.max(Number.isFinite(delay) ? delay : 0, 0), response.status);
        }
        return response;
      },
    };
    try {
      const result = await job(context);
      const today = result.dossier.today;
      const liveIds = new Set(result.dossier.tournaments.filter((t) => isLive(t, today)).map((t) => t.id));
      state.failures = 0;
      delete state.lastError;
      delete state.retryAfterUntil;
      state.nextAllowedAt = this.now() + refreshInterval(result.dossier, this.now());
      state.snapshot = result;
      // Bound storage; keep source pages for tournaments still in the dossier.
      const ids = new Set([...result.dossier.tournaments, ...(result.dossier.upcoming ?? [])].map(t => t.id));
      for (const key of Object.keys(state.entries)) {
        const id = key.match(/^(?:card|meta:v2|round|ranking|final|sched|field|oppday|seen|snrfix|roundend):(\d+)/)?.[1];
        // Pages of upcoming candidates that were not shown (another level, unreadable) are kept for a
        // day, so the same candidates are not asked for again on every refresh.
        if (id && !ids.has(id)) {
          if (!key.startsWith("meta:v2:") || this.now() - state.entries[key].at > META_TTL) delete state.entries[key];
        }
        // Pairing pages, rankings and pairing markers matter only while their tournament runs.
        else if (/^(?:round|ranking|seen|oppday|snrfix|roundend):/.test(key) && !liveIds.has(key.split(":")[1])) delete state.entries[key];
        // Failure markers matter only for their short wait.
        else if (key.startsWith("fail:") && this.now() - state.entries[key].at > RETRY_FAILED) delete state.entries[key];
        // Opponent lookups are not tied to a listed tournament; drop them once they would be refetched anyway.
        else if (key.startsWith("glance:") && this.now() - state.entries[key].at > HISTORY_TTL) delete state.entries[key];
      }
      await this.store.write(state);
      log({ ok: true, live: liveIds.size > 0, nextInSeconds: Math.round((state.nextAllowedAt - this.now()) / 1000) });
      return reply(result);
    } catch (error) {
      state.failures += 1;
      // While a tournament runs, a passing hiccup (a 500, one odd page) must not hide a new pairing
      // for a quarter of an hour; refusals (429, captcha) still get their full hold below.
      const live = state.snapshot?.dossier.tournaments.some((t) => isLive(t, rigaToday(new Date(this.now())))) ?? false;
      const cap = live && !isRefusal(error) ? LIVE_RETRY_MAX : 15 * MINUTE;
      const backoff = Math.min(cap, RETRY_BASE * 2 ** Math.min(state.failures - 1, 4));
      state.nextAllowedAt = this.now() + Math.max(backoff, error instanceof SourceError ? error.retryAfter : 0);
      const message = error instanceof Error ? error.message : "Neizdevās nolasīt avotu.";
      state.lastError = message;
      state.retryAfterUntil = error instanceof SourceError && error.retryAfter > 0 ? this.now() + error.retryAfter : undefined;
      if (state.snapshot) state.snapshot = { ...state.snapshot, stale: true, warning: `Atjaunošana neizdevās. ${message} Rādu datus no ${formatStamp(state.snapshot.dossier.fetchedAt)}.` };
      await this.store.write(state);
      log({ ok: false, error: message, failures: state.failures, nextInSeconds: Math.round((state.nextAllowedAt - this.now()) / 1000) });
      if (state.snapshot) return reply(state.snapshot);
      return { ok: false, error: message, nextCheckAt: new Date(state.nextAllowedAt).toISOString() };
    }
  }
}
