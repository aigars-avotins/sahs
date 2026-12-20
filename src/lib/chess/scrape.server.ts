import {
  buildDossier, countParticipants, decodeEntities, parsePlayerCard, parseRoundClock,
  parseRoundPairing, parseSearchResults, parseTournamentMeta,
  isBye, parseRoundDate, roundFinished, parseFederationList, parsePlacing, parseSchedule, parseRoundNumber, pendingGameFromCard, rigaToday, type CardParse, type SearchHit, type TournamentMeta,
} from "./parse";
import { CACHE_OBJECT, EXTRA_PLACE, EXTRA_TOURNAMENTS, PLAYER } from "./config";
import { classOfName, sportClass } from "./insights";
import { chessResultsHref } from "./source-url";
import { ACTIVE_TTL, FINISH_DAYS, FINISH_TTL, HISTORY_TTL, META_TTL, MINUTE, SEARCH_TTL, SourceError, daysBefore, isRefusal, type SourceContext } from "./coordinator.server";
import type { LoadResult, NextGame, OpponentDay, OpponentGlance, Placing, ScheduleRow, Upcoming } from "./types";
const FIDE_ID = PLAYER.fideId;
const UA = "ValtersAssistant/2.0 (personal chess dashboard; +https://kalns.eu)";
const MAX_TOURNAMENTS = 100;
/** Pairing page of a round whose pairing is already known. */
const PAIRED_TTL = 3 * 60_000;
/** Final ranking lists change only for late corrections. */
const FINAL_TTL = 30 * 24 * 60 * MINUTE;
/** Upcoming tournaments: the federation's list and their pages. */
const UPCOMING_TTL = 12 * 60 * MINUTE;
/** At most this many upcoming candidates get their tournament page read (date, place, rating). */
const UPCOMING_MAX = 6;
const SEARCH_URL = "https://chess-results.com/spielersuche.aspx?lan=1";

function storeCookies(jar: Map<string, string>, response: Response) {
  const list = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  for (const cookie of list) {
    const pair = cookie.split(";")[0] || "";
    const eq = pair.indexOf("=");
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}
async function request(source: SourceContext, url: string, jar = new Map<string, string>(), init?: RequestInit): Promise<{ url: string; html: string }> {
  let current = url;
  let options = init;
  for (let hop = 0; hop < 4; hop++) {
    const response = await source.request(current, {
      ...options, redirect: "manual",
      headers: {
        "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en",
        ...(jar.size ? { Cookie: [...jar.entries()].map(([k,v]) => `${k}=${v}`).join("; ") } : {}),
        ...options?.headers,
      },
    });
    storeCookies(jar, response);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new SourceError("Avots novirzīja bez adreses.");
      current = new URL(location, current).href;
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && options?.method === "POST")) options = undefined;
      continue;
    }
    const html = await response.text();
    if (/captcha|verify you are human|cf-chl-|access denied/i.test(html)) throw new SourceError("Avots pieprasa pārbaudi; pieprasījumi apturēti.", 15 * 60_000);
    return { url: current, html };
  }
  throw new SourceError("Avots pārāk daudz novirzīja.");
}
/** Player search by FIDE ID; null when the search form itself is not recognized. */
async function searchFide(source: SourceContext, fideId: string): Promise<SearchHit[] | null> {
  const jar = new Map<string, string>();
  const page = await request(source, SEARCH_URL, jar);
  if (!formField(page.html, "__VIEWSTATE")) return null;
  const body = new URLSearchParams({
    __LASTFOCUS: "", __EVENTTARGET: "", __EVENTARGUMENT: "", __VIEWSTATE: formField(page.html, "__VIEWSTATE"),
    __VIEWSTATEGENERATOR: formField(page.html, "__VIEWSTATEGENERATOR"), __EVENTVALIDATION: formField(page.html, "__EVENTVALIDATION"),
    "ctl00$P1$txt_fideID": fideId, "ctl00$P1$combo_Sort": "0",
    "ctl00$P1$combo_anzahl_zeilen": "1", "ctl00$P1$cb_suchen": "Search",
  });
  const result = await request(source, page.url, jar, { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: page.url, Origin: new URL(page.url).origin } });
  return parseSearchResults(result.html).filter(h => h.fideId === fideId);
}

async function searchPlayer(source: SourceContext): Promise<SearchHit[]> {
  return source.memo("search", SEARCH_TTL, async () => {
    const hits = await searchFide(source, FIDE_ID);
    if (!hits) throw new Error("Meklēšanas lapa nav atpazīta.");
    if (!hits.length) throw new Error("Spēlētāja meklēšanas rezultāti nav atpazīti; iepriekšējā vēsture saglabāta.");
    const unique = new Map(hits.map(h => [h.id, h]));
    for (const extra of EXTRA_TOURNAMENTS) if (!unique.has(extra.id)) unique.set(extra.id, extra);
    return [...unique.values()].slice(0, MAX_TOURNAMENTS);
    // A broken search page must not freeze a running tournament: its own pages still work.
  }, { keepStale: true });
}

async function searchByFide(source: SourceContext, fideId: string): Promise<SearchHit[]> {
  return source.memo(`glance:${fideId}`, HISTORY_TTL, async () => (await searchFide(source, fideId) ?? []).slice(0, 30), { optional: true });
}

function glanceFrom(fideId: string, hits: SearchHit[]): OpponentGlance {
  const recent = [...hits]
    .sort((a, b) => (a.endDate < b.endDate ? 1 : a.endDate > b.endDate ? -1 : 0))
    .slice(0, 3)
    .map((hit) => ({
      name: hit.tournamentName,
      endDate: hit.endDate,
      rank: hit.rank,
      rounds: hit.rounds,
      fieldSize: hit.fieldSize,
    }));
  const ranks = hits.map((hit) => hit.rank).filter((rank): rank is number => rank != null && rank > 0);
  return {
    fideId,
    tournaments: hits.length,
    bestRank: ranks.length ? Math.min(...ranks) : null,
    recent,
  };
}

/**
 * Adds the opponent's recent tournaments. A pairing seen for the first time is published without
 * it: the lookup costs up to three more source requests, which would push the refresh past the
 * visitor's wait and delay the pairing itself. The next refresh (30 s later) fills it in.
 */
export async function withGlance(source: SourceContext, next: NextGame, tournamentId: string): Promise<NextGame> {
  if (isBye(next.opponent)) return next;
  const seen = `seen:${tournamentId}:${next.round}:${next.opponentSnr || next.opponent}`;
  if (source.peek(seen) === undefined) {
    await source.memo(seen, HISTORY_TTL, async () => true);
    return next;
  }
  try {
    let fide = next.opponentFideId && next.opponentFideId !== "0" ? next.opponentFideId : "";
    if (next.opponentSnr) {
      // The opponent's card this round: their games so far in this tournament, and their FIDE ID.
      const snr = next.opponentSnr;
      const card = await source.memo(`oppday:${tournamentId}:${snr}:${next.round}`, HISTORY_TTL, async () => {
        const parsed = await readCard(source, tournamentId, snr);
        const day: OpponentDay = {
          points: parsed.points,
          games: parsed.games
            .filter((game) => game.round < next.round && game.score != null)
            .map((game) => ({ round: game.round, opponent: game.opponent, result: game.result, color: game.color })),
        };
        return { fideId: parsed.fideId, day };
      }, { optional: true });
      next = { ...next, oppDay: card.day };
      fide ||= card.fideId;
    }
    if (!fide || fide === "0" || fide === FIDE_ID) return next;
    const hits = await searchByFide(source, fide);
    if (!hits.length) return { ...next, opponentFideId: fide };
    return { ...next, opponentFideId: fide, glance: glanceFrom(fide, hits) };
  } catch (error) {
    // The glance is optional, but a source refusal must reach the coordinator's guard.
    if (isRefusal(error)) throw error;
    return next;
  }
}

function formField(html: string, name: string): string {
  const tag = html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`, "i"))?.[0] || "";
  return decodeEntities(tag.match(/value="([^"]*)"/)?.[1] || "");
}

const DETAILS_BUTTON = /(?:id|name)=["'](?:ctl00_P1_|ctl00\$P1\$)?cb_alleDetails["']/i;

async function tournamentMetaHtml(source: SourceContext, id: string): Promise<string> {
  const jar = new Map<string, string>();
  const page = await request(source, `https://chess-results.com/tnr${id}.aspx?lan=1&turdet=YES`, jar);
  if (!DETAILS_BUTTON.test(page.html) || !formField(page.html, "__VIEWSTATE")) return page.html;
  try {
    const body = new URLSearchParams({
      __EVENTTARGET: "",
      __EVENTARGUMENT: "",
      __VIEWSTATE: formField(page.html, "__VIEWSTATE"),
      __VIEWSTATEGENERATOR: formField(page.html, "__VIEWSTATEGENERATOR"),
      __EVENTVALIDATION: formField(page.html, "__EVENTVALIDATION"),
      cb_alleDetails: "Show tournament details",
    });
    const opened = await request(source, page.url, jar, {
      method: "POST",
      body,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: page.url,
        Origin: new URL(page.url).origin,
      },
    });
    const text = opened.html.replace(/<[^>]+>/g, " ");
    if (!DETAILS_BUTTON.test(opened.html) || /Number of rounds\s+\d+/i.test(text) || /\bDate\s+\d{4}\/\d{2}\/\d{2}/i.test(text)) return opened.html;
  } catch (error) {
    if (isRefusal(error)) throw error;
    // The closed page still has the games; missing place and date stay marked hidden.
  }
  return page.html;
}

async function participantCount(source: SourceContext, id: string): Promise<number | null> {
  for (const art of ["1", "0"]) {
    try {
      const html = (await request(source, `https://chess-results.com/tnr${id}.aspx?lan=1&art=${art}&fed=LAT&turdet=YES&flag=30`)).html;
      const count = countParticipants(html);
      if (count) return count;
    } catch (error) {
      if (isRefusal(error)) throw error;
      // The other list may still be public.
    }
  }
  return null;
}

export async function scrapeDossier(source: SourceContext): Promise<Extract<LoadResult, { ok: true }>> {
  const hits = await searchPlayer(source);
  const today = rigaToday();
  const cards: Array<CardParse | null> = [], metas: Array<TournamentMeta | null> = [], nextGames: Array<NextGame | null> = [];
  const placings: Array<Placing | null> = [], schedules: ScheduleRow[][] = [], provisionals: boolean[] = [];
  const preparedHits: SearchHit[] = [];
  // Serial source access, shared memo entries: historical pages are never fetched every refresh.
  for (const hit of hits) {
    let active = false;
    try {
      const row = await tournamentData(source, hit, today, (value) => { active = value; });
      preparedHits.push(row.hit); cards.push(row.card); metas.push(row.meta); nextGames.push(row.next);
      placings.push(row.placing); schedules.push(row.schedule); provisionals.push(row.provisional);
    } catch (error) {
      // A refusal stops everything (the guard must see it), and so does a broken running tournament:
      // the last good snapshot is better than one without its games.
      if (isRefusal(error) || active) throw error;
      // One old tournament that disappeared or changed layout must not block the live ones.
      preparedHits.push(hit); cards.push(null); metas.push(null); nextGames.push(null);
      placings.push(null); schedules.push([]); provisionals.push(false);
    }
  }
  const upcoming = await optional(upcomingFor(source, preparedHits, metas, placings, today), []);
  return {
    ok: true, stale: false, warning: null,
    dossier: buildDossier({ hits: preparedHits, cards, metas, nextGames, placings, schedules, provisionals, upcoming, fetchedAt: new Date().toISOString(), today, fideId: FIDE_ID }),
  };
}

/** The card shows someone else: asked again at once with a fresh start number, so no failure wait. */
class IdentityMismatch extends Error {
  readonly retryNow = true;
}

/** A player's card in a tournament (art=9), parsed. */
async function readCard(source: SourceContext, tournamentId: string, snr: string): Promise<CardParse> {
  return parsePlayerCard((await request(source, `https://chess-results.com/tnr${tournamentId}.aspx?lan=1&art=9&snr=${snr}`)).html);
}

async function tournamentData(source: SourceContext, found: SearchHit, today: string, onActive: (active: boolean) => void) {
  // Before round 1 the organiser may re-sort the start list, and the start number from the hourly
  // search then belongs to someone else. A corrected number found below holds until the search changes.
  const fixKey = `snrfix:${found.id}:${found.snr}`;
  const moved = source.peek<{ snr: string; playerHref: string }>(fixKey);
  let hit: SearchHit = moved ? { ...found, ...moved } : found;
  const metaKey = `meta:v2:${hit.id}`;
  // The upcoming list saves an unreadable page as null; once Valters is entered, read it again.
  const cached = await source.memo(metaKey, source.peek(metaKey) === null ? 0 : META_TTL, async () => parseTournamentMeta(await tournamentMetaHtml(source, hit.id)), { keepStale: true });
  if (!cached) throw new Error("Turnīra lapa vēl nav nolasāma.");
  // Copy: the memoized value is shared state and must not absorb local fallbacks.
  const meta = { ...cached, location: cached.location || EXTRA_PLACE[hit.id] || "" };
  if (!hit.fieldSize && !meta.fieldSize) {
    const size = await source.memo(`field:${hit.id}`, HISTORY_TTL, () => participantCount(source, hit.id), { optional: true });
    if (size) meta.fieldSize = size;
  }
  const endDate = meta.eventDate || hit.endDate;
  // Same rule as the page: without a published start date the end date is the start.
  const active = Boolean(endDate) && (meta.startDate || endDate) <= today && endDate >= today;
  onActive(active);
  // The final round's result often appears after the last visit of the day: re-check hourly for a few days.
  const justEnded = !active && Boolean(endDate) && endDate < today && endDate >= daysBefore(today, FINISH_DAYS);
  const cardTtl = active ? ACTIVE_TTL : justEnded ? FINISH_TTL : HISTORY_TTL;
  const loadCard = (snr: string) => async () => {
    const parsed = await readCard(source, hit.id, snr);
    // Strips every accent (not only Latvian ones, as foldName does) and all but letters: only to
    // confirm the card is Valters's own, whatever spelling the organiser typed.
    const normalize = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z]/g, "");
    if (normalize(parsed.name) !== normalize(hit.name)) throw new IdentityMismatch("Spēlētāja identitāte neatbilst; iepriekšējie dati saglabāti.");
    return parsed;
  };
  let card: CardParse;
  try {
    card = await source.memo(`card:${hit.id}`, cardTtl, loadCard(hit.snr), { keepStale: !active });
  } catch (error) {
    if (!(error instanceof IdentityMismatch)) throw error;
    // The start number moved: ask the search again (not from its cache) for this tournament.
    const fresh = (await searchFide(source, FIDE_ID))?.find((row) => row.id === hit.id);
    if (!fresh || fresh.snr === hit.snr) throw error;
    card = await source.memo(`card:${hit.id}`, cardTtl, loadCard(fresh.snr), { keepStale: !active });
    hit = { ...hit, snr: fresh.snr, playerHref: fresh.playerHref };
    await source.memo(fixKey, HISTORY_TTL, async () => ({ snr: fresh.snr, playerHref: fresh.playerHref }));
  }
  let next: NextGame | null = null;
  let placing: Placing | null = null;
  let provisional = false;
  if (active) {
    next = pendingGameFromCard(card, hit.playerHref);
    const lastRound = Math.max(0, ...card.games.filter(g => g.score != null).map(g => g.round));
    const round = next?.round || lastRound + 1;
    if (round <= (meta.roundsScheduled ?? round)) {
      const url = `https://chess-results.com/tnr${hit.id}.aspx?lan=1&art=2&rd=${round}&flag=30`;
      const roundKey = `round:${hit.id}:${round}`;
      // Once Valters's seat is on the page it rarely changes; the card (every 30 s) still shows
      // the result. Re-reading the page only every few minutes halves the requests to the source.
      const known = source.peek<{ seat: { pending: boolean } | null }>(roundKey)?.seat?.pending;
      const parsed = await optional(source.memo(roundKey, known ? PAIRED_TTL : ACTIVE_TTL, async () => {
        const html = (await request(source, url)).html;
        if (!/<title>[\s\S]*Chess-Results/i.test(html) && !/class=["']CR/i.test(html)) throw new Error("Izlozes lapa nav atpazīta.");
        // A page for a round that is not paired yet may show another round: ignore its seat then.
        const shown = parseRoundNumber(html);
        if (shown != null && shown !== round) return { seat: null, startsAt: "", startsOn: "" };
        return { seat: parseRoundPairing(html, hit.snr, round, url, card.name), startsAt: parseRoundClock(html), startsOn: parseRoundDate(html), shown };
      }, { keepStale: true }), { seat: null, startsAt: "", startsOn: "" });
      const when = { startsAt: parsed.startsAt, startsOn: parsed.startsOn || undefined };
      if (parsed.seat?.pending) next = { ...parsed.seat, ...when };
      // A bye only from a page that says it is this round: without round dates an unpaired round can
      // show the previous one, and its bye would be announced again. The card credits a real bye.
      else if (parsed.seat && isBye(parsed.seat.opponent) && "shown" in parsed && parsed.shown === round) next = { ...byeRound(round, url, null), ...when };
      else if (next) next = { ...next, url, ...when };
    }
    // The latest round was a bye and the next one is not paired yet: that bye is the news
    // (no opponent, no board; the point is already credited). Not after the last round: then the
    // tournament is over, and a "next" bye would keep it running (30 s checks) until midnight.
    const latest = [...card.games].sort((a, b) => b.round - a.round)[0];
    if (!next && latest && isBye(latest.opponent) && latest.round === lastRound && latest.round < (meta.roundsScheduled ?? Infinity)) {
      next = byeRound(latest.round, chessResultsHref(hit.playerHref), latest.score);
    }
    const ranking = await optional(
      source.memo(`ranking:${hit.id}`, 15 * 60_000, async () => {
        const html = (await request(source, `https://chess-results.com/tnr${hit.id}.aspx?lan=1&art=1`)).html;
        return { placing: parsePlacing(html, card.name, hit.snr, true) };
      }, { keepStale: true, optional: true }),
      null,
    );
    placing = ranking?.placing ?? null;
    // Valters's game is over, but other boards of that round may still play: until every board has
    // a result the place on his card is not settled (it once read 10. where the final list said 12.).
    // Once the next round is paired, chess-results has every result of this one.
    if (lastRound > 0 && !(next && next.round > lastRound)) {
      const doneKey = `roundend:${hit.id}:${lastRound}`;
      const done = await optional(
        source.memo(doneKey, source.peek(doneKey) === true ? HISTORY_TTL : PAIRED_TTL, async () =>
          roundFinished((await request(source, `https://chess-results.com/tnr${hit.id}.aspx?lan=1&art=2&rd=${lastRound}&flag=30`)).html, lastRound) ?? true, { optional: true }),
        true,
      );
      provisional = done === false;
    }
  } else if (endDate && endDate < today && card.games.some((game) => game.score != null)) {
    // Final list: shared place and tiebreaks. Re-read hourly while late results may still come.
    placing = await optional(
      source.memo(`final:${hit.id}`, justEnded ? FINISH_TTL : FINAL_TTL, async () =>
        parsePlacing((await request(source, `https://chess-results.com/tnr${hit.id}.aspx?lan=1&art=1`)).html, card.name, hit.snr, false), { keepStale: true, optional: true }),
      null,
    );
  }
  // Round times for the day: known before any pairing, so the page can show the whole timetable.
  const soon = Boolean(endDate) && endDate >= today && (meta.startDate || endDate) <= daysAfter(today, 1);
  const schedule = soon
    ? await optional(source.memo(`sched:${hit.id}`, 60 * MINUTE, async () => parseSchedule((await request(source, `https://chess-results.com/tnr${hit.id}.aspx?lan=1&art=14`)).html), { keepStale: true }), [])
    : [];
  if (next) next = await withGlance(source, next, hit.id);
  return { hit: { ...hit, endDate }, card, meta, next, placing, schedule, provisional };
}

function daysAfter(day: string, days: number): string {
  return daysBefore(day, -days);
}

const LEVEL_FROM_CLASS: Record<string, string> = { IV: "4. sporta klase", III: "3. sporta klase", II: "2. sporta klase", I: "1. sporta klase" };

/**
 * Tournaments for Valters's level that he is not entered in: from the federation's list, those
 * whose name says the same sports class as his current one (from the latest ranking list, else
 * his latest tournament). Only a few candidates get their page read.
 */
async function upcomingFor(
  source: SourceContext,
  hits: SearchHit[],
  metas: Array<TournamentMeta | null>,
  placings: Array<Placing | null>,
  today: string,
): Promise<Upcoming[]> {
  const order = hits.map((hit, index) => ({ hit, index, date: metas[index]?.eventDate || hit.endDate || "" })).sort((a, b) => (a.date < b.date ? 1 : -1));
  const own = order.map((row) => placings[row.index]?.ownClass).find((value) => value && LEVEL_FROM_CLASS[value]);
  const level = own ? LEVEL_FROM_CLASS[own] : order.map((row) => sportClass({ id: row.hit.id, name: metas[row.index]?.name || row.hit.tournamentName })).find(Boolean);
  if (!level) return [];
  const listed = await source.memo("fed:LAT", UPCOMING_TTL, async () => parseFederationList((await request(source, "https://chess-results.com/fed.aspx?lan=1&fed=LAT")).html), { keepStale: true });
  const known = new Set(hits.map((hit) => hit.id));
  // Past events already read are left out before the cap: the list is sorted by last update, so
  // finished ones could otherwise fill every place and hide a tournament still to come.
  const past = (id: string) => {
    const meta = source.peek<TournamentMeta | null>(`meta:v2:${id}`);
    const date = meta?.eventDate || meta?.startDate || "";
    return Boolean(date) && date < today;
  };
  const candidates = listed.filter((row) => !known.has(row.id) && classOfName(row.name) === level && !past(row.id)).slice(0, UPCOMING_MAX);
  const found: Upcoming[] = [];
  for (const row of candidates) {
    // A page that cannot be read is remembered as null too, so it is not asked again every refresh.
    const meta = await source.memo(`meta:v2:${row.id}`, UPCOMING_TTL, async () => optional(tournamentMetaHtml(source, row.id).then(parseTournamentMeta), null), { keepStale: true });
    const date = meta?.startDate || meta?.eventDate || "";
    if (!meta || !date || (meta.eventDate || date) < today) continue;
    found.push({
      id: row.id,
      // The list's name keeps the class ("… līga III sporta klasēm"); some page titles drop it.
      name: (row.name.length >= (meta.name || "").length ? row.name : meta.name).trim(),
      url: chessResultsHref(`tnr${row.id}.aspx?lan=1`),
      startDate: date,
      endDate: meta.eventDate || date,
      location: meta.location,
      timeControl: meta.timeControl,
      rounds: meta.roundsScheduled,
      fideRated: Boolean(meta.fideRated),
    });
  }
  return found.sort((a, b) => (a.startDate < b.startDate ? -1 : 1));
}

function byeRound(round: number, url: string, points: number | null): NextGame {
  return {
    round, board: 0, color: "unknown", opponent: "brīvs", opponentTitle: "", opponentRating: null,
    opponentFed: "", opponentPoints: null, url, startsAt: "", byePoints: points,
  };
}

/**
 * The pairing and standings pages add to the player card but must not stop a live refresh: a
 * passing error there leaves the card's games and pending pairing in place. Refusals still abort.
 */
export async function optional<T>(work: Promise<T>, fallback: T): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (isRefusal(error)) throw error;
    return fallback;
  }
}

export async function loadDossier(): Promise<LoadResult> {
  // There is deliberately no "force" option: neither the refresh button nor another browser may bypass the shared guard.
  if (import.meta.env.VITE_CLOUDFLARE === "1") {
    const { env } = await import("cloudflare:workers");
    const namespace = (env as unknown as { CHESS_CACHE: DurableObjectNamespace }).CHESS_CACHE;
    if (!namespace) throw new Error("CHESS_CACHE saistījums nav konfigurēts.");
    const response = await namespace.get(namespace.idFromName(CACHE_OBJECT)).fetch("https://cache/dossier");
    return response.json() as Promise<LoadResult>;
  }
  const { loadWithFileCache } = await import("./file-cache.server");
  return loadWithFileCache(scrapeDossier);
}
