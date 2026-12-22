/**
 * A tournament weekend in fast-forward: the site's real server code (the Durable Object with its
 * coordinator, scraper, alerts and push) against a made-up chess-results, one phone, and a clock that
 * jumps to the next timer. Every tournament and opponent here is invented.
 *
 * The made-up pages follow what the real ones do during play: the player's card and the plain
 * ranking count every result entered so far, also of a round still going on; the ranking after a
 * given round (rd=N) does not, but it loses its tiebreaks once a later round has a result.
 */
import { registerHooks } from "node:module";
import { rigaInstant } from "../src/lib/chess/parse";
import type { Dossier, LoadResult } from "../src/lib/chess/types";
import { toBase64Url } from "../src/lib/push/webpush";
import { decrypt, sqlite } from "./helpers";

// The Durable Object's base class exists only in the Workers runtime.
const DURABLE_OBJECT = "data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }";
registerHooks({
  resolve: (specifier, context, next) => (specifier === "cloudflare:workers" ? { url: DURABLE_OBJECT, format: "module", shortCircuit: true } : next(specifier, context)),
});
const { ChessCache } = await import("../src/chess-cache");

/* ---------- the clock ---------- */

export const clock = { now: 0 };
export const riga = (day: string, time: string) => rigaInstant(day, time)!;
const RealDate = Date;
const realImmediate = setImmediate;
const realTimeout = setTimeout;
type Timer = { at: number; run: () => void; unref(): Timer; ref(): Timer };
let timers: Timer[] = [];
globalThis.Date = class extends RealDate {
  // @ts-expect-error -- the same arguments as Date
  constructor(...args) { if (args.length) super(...args); else super(clock.now); }
  static now() { return clock.now; }
} as DateConstructor;
globalThis.setTimeout = ((run: () => void, ms = 0) => {
  const timer: Timer = { at: clock.now + ms, run, unref: () => timer, ref: () => timer };
  timers.push(timer);
  return timer;
}) as unknown as typeof setTimeout;
globalThis.clearTimeout = ((timer: Timer) => { timers = timers.filter((other) => other !== timer); }) as unknown as typeof clearTimeout;

/** Waits for real work (crypto, promises); when nothing moves any more, the clock jumps to the next timer. */
async function settle<T>(work: Promise<T>): Promise<T> {
  let outcome: { value: T } | { error: unknown } | null = null;
  work.then((value) => { outcome = { value }; }, (error) => { outcome = { error }; });
  for (let idle = 0; ; ) {
    for (let i = 0; i < 25; i++) await new Promise((resolve) => realImmediate(resolve));
    if (outcome) break;
    const timer = timers.sort((a, b) => a.at - b.at).shift();
    if (timer) {
      clock.now = Math.max(clock.now, timer.at);
      timer.run();
      idle = 0;
    } else {
      await new Promise((resolve) => realTimeout(resolve, 1));
      if (++idle > 3000) throw new Error("The rehearsal is stuck: nothing to wait for.");
    }
  }
  const done = outcome as { value: T } | { error: unknown };
  if ("error" in done) throw done.error;
  return done.value;
}

/** Time passes: what still runs in the background goes on, timer by timer. */
async function pass(until: number) {
  for (;;) {
    for (let i = 0; i < 25; i++) await new Promise((resolve) => realImmediate(resolve));
    const timer = timers.sort((a, b) => a.at - b.at)[0];
    if (!timer || timer.at > until) break;
    timers.shift();
    clock.now = Math.max(clock.now, timer.at);
    timer.run();
  }
  clock.now = Math.max(clock.now, until);
}

/* ---------- a made-up tournament ---------- */

const ME = 11;
const slash = (day: string) => day.replaceAll("-", "/");
const pts = (value: number) => (value % 1 ? `${Math.floor(value)},5` : String(value));
const page = (title: string, body: string) => `<html><head><title>\n\tChess-Results Server Chess-results.com - ${title}\n</title></head><body>${body}</body></html>`;
const table = (head: string[], rows: string[]) => `<table class="CRs1"><tr class="CRg1b">${head.map((cell) => `<th>${cell}</th>`).join("")}</tr>${rows.join("")}</table>`;
const row = (cells: Array<string | number>) => `<tr class="CRg1 LAT">${cells.map((cell) => `<td class="CR">${cell}</td>`).join("")}</tr>`;
/** A line of the facts above the games on a player's card: a plain row, as on the real page. */
const fact = (label: string, value: string | number) => `<tr><td class="CR">${label}</td><td class="CR">${value}</td></tr>`;

export type Event = ReturnType<typeof tournament>;

type Board = { white: number; black: number; score: number; done: number };

/**
 * A Swiss tournament of 30: `script` holds Valters's results; the other boards end one by one, some
 * before his and the last one after. `entered`: when the search starts to find him in it.
 * `correction`: the arbiter changes his result of a round afterwards.
 */
export function tournament({ id, name, rounds, script, seed = 1, entered = 0, correction }: {
  id: string;
  name: string;
  rounds: Array<[day: string, time: string]>;
  script: number[];
  seed?: number;
  entered?: number;
  correction?: { round: number; at: number; score: number };
}) {
  let state = seed;
  const random = () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const players = Array.from({ length: 30 }, (_, i) => ({ snr: i + 1, name: i + 1 === ME ? "Avotins, Valters" : `Izdomāts${String(i + 1).padStart(2, "0")}, Vārds`, points: 0, met: new Set<number>() }));
  const plan = rounds.map(([day, time], index) => {
    const start = riga(day, time);
    const free = [...players].sort((a, b) => b.points - a.points || a.snr - b.snr);
    const boards: Board[] = [];
    while (free.length) {
      const a = free.shift()!;
      const b = free.splice(Math.max(0, free.findIndex((other) => !a.met.has(other.snr))), 1)[0];
      a.met.add(b.snr);
      b.met.add(a.snr);
      const [white, black] = (index + boards.length) % 2 ? [a, b] : [b, a];
      const mine = a.snr === ME || b.snr === ME;
      const draw = random() < 0.15;
      const score = mine ? (white.snr === ME ? script[index] : 1 - script[index]) : draw ? 0.5 : random() < 0.5 ? 1 : 0;
      white.points += score;
      black.points += 1 - score;
      boards.push({ white: white.snr, black: black.snr, score, done: start + (mine ? 18 : 8 + random() * 24) * 60_000 });
    }
    // The last board to finish is never his: his place changes after his own game.
    boards.filter((board) => board.white !== ME && board.black !== ME).at(-1)!.done = start + 34 * 60_000;
    return { round: index + 1, day, time, paired: start - 8 * 60_000, boards, end: start + 34 * 60_000 };
  });
  const paired = (at: number) => plan.filter((round) => round.paired <= at);
  /** White's score as chess-results has it at that moment; null while the game goes on. */
  const scoreOf = (board: Board, at: number) => {
    if (board.done > at) return null;
    const corrected = correction && at >= correction.at && plan[correction.round - 1].boards.find((item) => item.white === ME || item.black === ME) === board;
    return corrected ? (board.white === ME ? correction.score : 1 - correction.score) : board.score;
  };

  /** Places at a moment, over the rounds up to `last`. */
  const standing = (at: number, last = Infinity, tiebreaks = true) => {
    const points = new Map(players.map((player) => [player.snr, 0]));
    const opponents = new Map(players.map((player) => [player.snr, [] as number[]]));
    const add = (snr: number, score: number) => points.set(snr, points.get(snr)! + score);
    for (const board of paired(at).filter((round) => round.round <= last).flatMap((round) => round.boards)) {
      opponents.get(board.white)!.push(board.black);
      opponents.get(board.black)!.push(board.white);
      const score = scoreOf(board, at);
      if (score != null) { add(board.white, score); add(board.black, 1 - score); }
    }
    return players
      .map(({ snr, name }) => ({ snr, name, points: points.get(snr)!, tiebreak: tiebreaks ? opponents.get(snr)!.reduce((sum, other) => sum + points.get(other)!, 0) : 0 }))
      .sort((a, b) => b.points - a.points || b.tiebreak - a.tiebreak || a.snr - b.snr)
      .map((line, index) => ({ ...line, rank: index + 1 }));
  };
  const link = (snr: number) => `<a href="tnr${id}.aspx?lan=1&amp;art=9&amp;snr=${snr}">${players[snr - 1].name}</a>`;
  const [startDate, endDate] = [rounds[0][0], rounds.at(-1)![0]];

  return {
    id, name, plan, startDate, endDate, entered,
    /** The true place after a finished round, and the places of everyone with the same points. */
    truth(round: number, at = 0) {
      const lines = standing(Math.max(at, plan[round - 1].end), round);
      const mine = lines.find((line) => line.snr === ME)!;
      const same = lines.filter((line) => line.points === mine.points).map((line) => line.rank);
      return { rank: mine.rank, from: Math.min(...same), to: Math.max(...same), points: mine.points };
    },
    found: () => row([link(ME), "", "11662255", "Klubs", "LAT", `<a href="tnr${id}.aspx?lan=1">${name}</a>`, slash(endDate), "", rounds.length, players.length]),
    /** The tournament's page `art`; for the pairing and ranking pages of round `rd`. */
    page(art: string | null, rd: number, snr: number, at: number): string {
      if (art === null) return page(name, `<table><tr><td>Date</td><td>${slash(startDate)}${endDate === startDate ? "" : ` to ${slash(endDate)}`}</td></tr><tr><td>Time control (Rapid)</td><td>15 min + 5 sec</td></tr><tr><td>Location</td><td>Šaha nams, Rīga</td></tr><tr><td>Number of rounds</td><td>${rounds.length}</td></tr></table>`);
      if (art === "14") return page(name, `<h2>Playing schedule</h2>${table(["Round", "Date", "Time"], plan.map((round) => row([round.round, slash(round.day), round.time])))}`);
      if (art === "1") {
        const results = (round?: (typeof plan)[number]) => round?.boards.some((board) => board.done <= at);
        const lines = rd && !results(plan[rd - 1]) ? [] : standing(at, rd || Infinity, !(rd && results(plan[rd])));
        return page(name, `<h2>Rank after Round ${rd || paired(at).length}</h2>${table(["Rk.", "SNo", "", "Name", "FED", "Pts.", "&nbsp;TB1&nbsp;"], lines.map((line) => row([line.rank, line.snr, "III", link(line.snr), "LAT", pts(line.points), pts(line.tiebreak)])))}Tie Break1: Buchholz Tie-Breaks (variabel with parameter)`);
      }
      if (art === "2") {
        const round = paired(at).find((item) => item.round === rd) ?? paired(at).at(-1);
        if (!round) return page(name, "<p>-</p>");
        const before = new Map(standing(round.paired - 1).map((line) => [line.snr, pts(line.points)]));
        const result = (board: Board) => ({ "0": "0 - 1", "0.5": "½ - ½", "1": "1 - 0" })[String(scoreOf(board, at))] ?? "";
        return page(name, `<p>Round ${round.round} on ${slash(round.day)} at ${round.time}</p>${table(["Bo.", "No.", "", "White", "Rtg", "Pts.", "Result", "Pts.", "", "Black", "Rtg", "No."], round.boards.map((board, i) => row([i + 1, board.white, "III", link(board.white), 0, before.get(board.white)!, result(board), before.get(board.black)!, "III", link(board.black), 0, board.black])))}`);
      }
      const now = standing(at);
      const me = now.find((line) => line.snr === snr)!;
      const games = paired(at).map((round) => {
        const index = round.boards.findIndex((board) => board.white === snr || board.black === snr);
        const board = round.boards[index];
        const white = board.white === snr;
        const other = white ? board.black : board.white;
        const score = scoreOf(board, at);
        const own = score == null ? "" : white ? score : 1 - score;
        return row([round.round, index + 1, other, "III", link(other), 0, "LAT", "Klubs", pts(now.find((line) => line.snr === other)!.points), `<table><tr><td><div class="Farbe${white ? "w" : "s"}T"></div></td><td class="CR">${own === 0.5 ? "½" : own}</td></tr></table>`]);
      });
      return page(name, `<table>${fact("Name", me.name)}${fact("Points", pts(me.points))}${fact("Rank", games.length ? me.rank : "")}</table>${table(["Rd.", "Bo.", "SNo", "", "Name", "Rtg", "FED", "Club/City", "Pts.", "Res."], games)}`);
    },
  };
}

/* ---------- the site, chess-results and a phone ---------- */

export type Request = { at: number; kind: string; id?: string; round: number };
export type Push = { at: number; ttl: number; title: string; body: string };
/** The federation's list: the latest uploads, and the tournaments its filter "starts later" returns. */
export type Federation = { latest: Array<{ id: string; name: string }>; later: Array<{ id: string; name: string }> };

export async function world({ events, others = [], list = { latest: [{ id: "900009", name: "Izdomātais kauss IV sporta klasēm" }], later: [] }, fail = () => 0 }: {
  /** Tournaments Valters is entered in. */
  events: Event[];
  /** Tournaments of the list, whose pages can be read. */
  others?: Event[];
  list?: Federation;
  /** An HTTP error for this request, or 0. */
  fail?: (request: Request) => number;
}) {
  const requests: Request[] = [];
  const pushes: Push[] = [];
  /** What the page would show after every refresh. */
  const looks: Array<{ at: number; dossier: Dossier }> = [];
  const phone = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const form = '<input type="hidden" name="__VIEWSTATE" value="s" /><input type="hidden" name="__VIEWSTATEGENERATOR" value="g" /><input type="hidden" name="__EVENTVALIDATION" value="v" />';

  globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    if (url.hostname === "fcm.googleapis.com") {
      const message = JSON.parse(await decrypt(init.body as Uint8Array<ArrayBuffer>, phone, auth));
      pushes.push({ at: clock.now, ttl: Number(new Headers(init.headers).get("TTL")), ...message });
      return new Response(null, { status: 201 });
    }
    const id = url.pathname.match(/tnr(\d+)/)?.[1];
    const art = url.searchParams.get("art");
    const kind = id ? (art ? `art${art}` : "page") : url.pathname.includes("fed") ? "list" : "search";
    const request: Request = { at: clock.now, kind, id, round: Number(url.searchParams.get("rd")) };
    requests.push(request);
    const status = fail(request);
    if (status) return new Response("error", { status });
    const sent = new URLSearchParams(String(init.body ?? ""));
    if (kind === "search") return new Response(page("Search", form + (sent.get("ctl00$P1$txt_fideID") === "11662255" ? `<table>${events.filter((event) => event.entered <= clock.now).map((event) => event.found()).join("")}</table>` : "")));
    if (kind === "list") {
      const filter = sent.get("combo_tur_sel") ?? "0";
      const shown = filter === "0" ? list.latest : filter === "3" ? list.later : [];
      return new Response(page("LAT", `${form}<select name="combo_tur_sel" onchange="x"></select><table class="CRs2">${shown.map((item, i) => `<tr class="CRg2 LAT"><td>${i + 1}</td><td><a href="tnr${item.id}.aspx?lan=1">${item.name}</a></td><td>1 Hours</td></tr>`).join("")}</table>`));
    }
    const event = [...events, ...others].find((item) => item.id === id);
    return event ? new Response(event.page(art, request.round, Number(url.searchParams.get("snr")), clock.now)) : new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;

  const sql = sqlite();
  let alarm: number | null = null;
  const storage = {
    sql,
    transactionSync: (run: () => void) => run(),
    setAlarm: async (at: number) => { alarm = at; },
    getAlarm: async () => alarm,
    deleteAlarm: async () => { alarm = null; },
  };
  const cache = new ChessCache({ storage } as unknown as DurableObjectState, {} as Cloudflare.Env);
  /** Messages go out after the answer; a look counts once they are sent. */
  const look = async () => {
    await settle((cache as unknown as { sending: Promise<unknown> }).sending);
    const snapshot = JSON.parse(String(sql.exec("SELECT body FROM cache_meta WHERE id = 1").toArray()[0].body)).snapshot as Extract<LoadResult, { ok: true }> | undefined;
    if (snapshot) looks.push({ at: clock.now, dossier: snapshot.dossier });
  };
  const visit = async () => { await settle(cache.fetch()); await look(); };

  return {
    requests, pushes, looks, visit,
    async subscribe() {
      await settle(cache.subscribe({ endpoint: "https://fcm.googleapis.com/fcm/send/phone", keys: { p256dh: toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", phone.publicKey))), auth: toBase64Url(auth) } }));
      await look();
    },
    /** Time passes: the object's own alarms, and somebody opening the page at the given moments. */
    async runTo(until: number, visits: number[] = []) {
      const queue = [...visits].sort((a, b) => a - b);
      for (;;) {
        const next = Math.min(queue[0] ?? Infinity, alarm ?? Infinity);
        await pass(Math.min(next, until));
        if (next >= until) return;
        if (alarm != null && alarm <= clock.now) { alarm = null; await settle(cache.alarm()); await look(); }
        else if (queue.length && queue[0] <= clock.now) { queue.shift(); await visit(); }
      }
    },
  };
}
