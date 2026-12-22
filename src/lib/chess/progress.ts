import { foldName, isPlayed } from "./parse";
import { sportClass } from "./insights";
import { paceOf } from "./stats";
import type { Game, Tournament } from "./types";

/*
 * Rules used here (checked 2026-12):
 * - LŠF "Sporta klašu un titulu iegūšanas noteikumi" (26.02.2024, supplemented 20.08.2024):
 *   IV class: 60% or 1st place in a tournament of unqualified players (2.1);
 *   III class: 75% or 1st place in a tournament of IV class players (3.1);
 *   II class: 75% or 1st place in a tournament of III class players (4.1);
 *   Swiss at least 7 games (2.3, 3.4, 4.4); rapid counts (2.5, 3.6, 4.6);
 *   a fractional norm rounds to the nearest half point, .25 and .75 up (1.5);
 *   forfeit wins count in the table but not for the classification (1.7).
 * - FIDE Rapid and Blitz Rating Regulations, effective 1 March 2024: a first rating needs at least
 *   5 games against rated opponents, pooled over at most 26 months (6.1.4), and is published only
 *   when it is at least 1400; Ra adds two hypothetical 1800 opponents, both drawn (7.2.3);
 *   Ru = Ra + dp, at most 2200 (7.2.4); a zero score in the first event is disregarded (7.2.2).
 */

/** LŠF 1.5: to the nearest half point, with .25 and .75 rounded up. */
export function roundNorm(value: number): number {
  const whole = Math.floor(value + 1e-9);
  const fraction = value - whole;
  if (fraction < 0.25 - 1e-9) return whole;
  if (fraction < 0.75 - 1e-9) return whole + 0.5;
  return whole + 1;
}

type NormRule = { target: string; share: number };

/** Which class a tournament's norm gives, by the class of players it is for. */
const NORMS: Record<string, NormRule> = {
  Iesācēji: { target: "IV", share: 0.6 },
  "4. sporta klase": { target: "III", share: 0.75 },
  "3. sporta klase": { target: "II", share: 0.75 },
};

export const MIN_NORM_GAMES = 7;

export type NormResult = {
  tournamentId: string;
  /** The class this tournament's norm gives ("III"). */
  target: string;
  percent: number;
  /** Points over the board and games played over the board (forfeits and byes left out). */
  points: number;
  played: number;
  /** Rounds still to play (running tournament), 0 when finished. */
  remaining: number;
  /** Points needed with every remaining round played. */
  needed: number;
  firstPlace: boolean;
  met: boolean;
  /** Finished without the norm: by how much it was missed. */
  shortBy: number | null;
  /** Running: points still needed from the remaining rounds, and whether that is still possible. */
  toGo: number | null;
  possible: boolean;
};

export function normFor(tournament: Tournament): NormResult | null {
  const label = sportClass(tournament);
  const rule = label ? NORMS[label] : undefined;
  if (!rule) return null;
  const games = tournament.games.filter(isPlayed);
  const points = games.reduce((sum, game) => sum + (game.score ?? 0), 0);
  const done = new Set(tournament.games.filter((game) => game.score != null).map((game) => game.round)).size;
  const remaining = Math.max(0, (tournament.roundsScheduled ?? done) - done);
  if (!games.length && !remaining) return null;
  const total = games.length + remaining;
  const needed = roundNorm(rule.share * total);
  const firstPlace = remaining === 0 && tournament.rank === 1;
  const enough = total >= MIN_NORM_GAMES;
  const met = remaining === 0 && enough && (points >= needed || firstPlace);
  const toGo = remaining > 0 ? Math.max(0, needed - points) : null;
  return {
    tournamentId: tournament.id,
    target: rule.target,
    percent: Math.round(rule.share * 100),
    points,
    played: games.length,
    remaining,
    needed,
    firstPlace,
    met,
    shortBy: remaining === 0 && !met && enough ? Math.max(0, needed - points) : null,
    toGo,
    possible: enough && (toGo == null || toGo <= remaining),
  };
}

/**
 * The same norm if byes counted as played games. LŠF 1.7 leaves out forfeit wins and says nothing
 * about byes; this page leaves byes out too and shows this variant only where it would change the outcome.
 */
export function normWithByes(tournament: Tournament): NormResult | null {
  if (!tournament.games.some((game) => game.unplayed === "bye")) return null;
  return normFor({ ...tournament, games: tournament.games.map((game) => (game.unplayed === "bye" ? { ...game, unplayed: undefined } : game)) });
}

/** A finished tournament whose norm outcome would flip if its bye counted: that other outcome. */
export function byeFlip(tournament: Tournament, norm: NormResult): NormResult | null {
  if (norm.remaining > 0) return null;
  const other = normWithByes(tournament);
  return other && other.met !== norm.met ? other : null;
}

/** The official place: chess-results' rank after tiebreaks; a shared place without it is no single place. */
export function officialPlace(tournament: Tournament): number | null {
  if (tournament.rank != null && tournament.rank > 0) return tournament.rank;
  const placing = tournament.placing;
  if (placing?.rank) return placing.rank;
  return placing && placing.tied === 1 ? placing.from : null;
}

/** The same as text: "12.", or "6.–12." while only the shared place is known. */
export function placeText(tournament: Tournament): string | null {
  const place = officialPlace(tournament);
  if (place) return `${place}.`;
  return tournament.placing ? `${tournament.placing.from}.–${tournament.placing.to}.` : null;
}

/** Every scheduled round has a result: nothing more to pair, even if the end date is today. */
export function allRoundsDone(tournament: Tournament): boolean {
  const scheduled = tournament.roundsScheduled;
  if (scheduled == null || tournament.nextGame || tournament.awaitingPairing) return false;
  return new Set(tournament.games.filter((game) => game.score != null).map((game) => game.round)).size >= scheduled;
}

/** Rounds still to come: its place and points are not final yet. */
export function isRunning(tournament: Tournament, today: string): boolean {
  // Other boards of the last round still play: the place is not a result yet.
  if (tournament.provisional) return true;
  if (allRoundsDone(tournament)) return false;
  return Boolean(tournament.nextGame) || tournament.awaitingPairing || tournament.endDate >= today;
}

/** What the points are out of: a running tournament counts only the rounds with a result so far. */
export function roundsSoFar(tournament: Tournament, today: string): number {
  if (isRunning(tournament, today)) return new Set(tournament.games.filter((game) => game.score != null).map((game) => game.round)).size;
  return tournament.roundsScheduled ?? tournament.games.length;
}

/** Best official place among finished tournaments: a place after round 1 is not a result yet. */
export function bestPlace(tournaments: Tournament[], today: string): number | null {
  const places = tournaments.filter((t) => !isRunning(t, today)).map(officialPlace).filter((place): place is number => place != null);
  return places.length ? Math.min(...places) : null;
}

const CLASS_ORDER = ["", "IV", "III", "II", "I"];

/** Valters's class: the newest ranking list that shows one, else the best norm met here. */
export function currentClass(tournaments: Tournament[]): { label: string; source: "list" | "norms" | "none" } {
  const newest = [...tournaments]
    .filter((tournament) => tournament.placing?.ownClass && CLASS_ORDER.includes(tournament.placing.ownClass))
    .sort((a, b) => (a.endDate < b.endDate ? 1 : -1))[0];
  if (newest?.placing) return { label: newest.placing.ownClass, source: "list" };
  let best = "";
  for (const tournament of tournaments) {
    const norm = normFor(tournament);
    if (norm?.met && CLASS_ORDER.indexOf(norm.target) > CLASS_ORDER.indexOf(best)) best = norm.target;
  }
  return best ? { label: best, source: "norms" } : { label: "", source: "none" };
}

/** The next class and the tournament kind where its norm is made. */
export function nextClassStep(current: string): { target: string; tournamentFor: string; percent: number } | null {
  if (current === "") return { target: "IV", tournamentFor: "iesācēju (nekvalificētu šahistu)", percent: 60 };
  if (current === "IV") return { target: "III", tournamentFor: "IV sporta klases šahistu", percent: 75 };
  if (current === "III") return { target: "II", tournamentFor: "III sporta klases šahistu", percent: 75 };
  return null;
}

// FIDE 8.1.1: fractional score (0.50…1.00, in hundredths) → rating difference.
const DP = [
  0, 7, 14, 21, 29, 36, 43, 50, 57, 65, 72, 80, 87, 95, 102, 110, 117, 125, 133, 141, 149, 158, 166, 175, 184, 193, 202, 211,
  220, 230, 240, 251, 262, 273, 284, 296, 309, 322, 336, 351, 366, 383, 401, 422, 444, 470, 501, 538, 589, 677, 800,
];

export function dpFor(fraction: number): number {
  const hundredths = Math.round(Math.abs(fraction - 0.5) * 100);
  const value = DP[Math.min(50, hundredths)];
  return fraction >= 0.5 ? value : -value;
}

export type FideGame = { game: Game; tournament: Tournament; date: string };

export type FidePath = {
  /** Games that count: played, in FIDE-rated tournaments, against rated opponents, within 26 months. */
  counted: FideGame[];
  /** The first event's games, left out because the score there was zero (7.2.2). */
  disregarded: FideGame[];
  points: number;
  needed: number;
  /** Ru as FIDE would compute it now (null without counted games). */
  estimate: number | null;
  published: boolean;
};

export const FIDE_MIN_GAMES = 5;
export const FIDE_FLOOR = 1400;

function monthsBefore(day: string, months: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date.toISOString().slice(0, 10);
}

/**
 * FIDE keeps rapid, blitz and standard ratings apart; the path is for the rapid one. A time control
 * that cannot be read counts as rapid: that is what these junior events are.
 */
export function fideRapid(tournament: { fideRated: boolean; timeControl: string; name: string }): boolean {
  if (!tournament.fideRated) return false;
  const pace = paceOf(tournament.timeControl);
  return pace === "rapid" || (pace === "unknown" && paceOf(tournament.name) !== "blitz");
}

export function fidePath(tournaments: Tournament[], today: string): FidePath {
  const all: FideGame[] = tournaments
    .filter(fideRapid)
    .flatMap((tournament) =>
      tournament.games
        .filter((game) => isPlayed(game) && (game.opponentRating ?? 0) > 0)
        .map((game) => ({ game, tournament, date: tournament.endDate || tournament.startDate })),
    )
    .filter((row) => !row.date || row.date >= monthsBefore(today, 26))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.game.round - b.game.round));
  const firstId = all[0]?.tournament.id;
  const first = all.filter((row) => row.tournament.id === firstId);
  const firstFinished = first[0] ? first[0].tournament.endDate < today : false;
  const zeroFirst = first.length > 0 && firstFinished && first.every((row) => (row.game.score ?? 0) === 0);
  const disregarded = zeroFirst ? first : [];
  const counted = zeroFirst ? all.filter((row) => row.tournament.id !== firstId) : all;
  const points = counted.reduce((sum, row) => sum + (row.game.score ?? 0), 0);
  let estimate: number | null = null;
  if (counted.length) {
    const ra = (counted.reduce((sum, row) => sum + (row.game.opponentRating ?? 0), 0) + 2 * 1800) / (counted.length + 2);
    const p = (points + 1) / (counted.length + 2);
    estimate = Math.min(2200, Math.round(ra + dpFor(p)));
  }
  return {
    counted,
    disregarded,
    points,
    needed: Math.max(0, FIDE_MIN_GAMES - counted.length),
    estimate,
    published: counted.length >= FIDE_MIN_GAMES && estimate != null && estimate >= FIDE_FLOOR,
  };
}

/** "Build Your Dreams" from "“Build Your Dreams”- 3.sp. kl. klasif. turnīrs - III posms (28.11.2026)". */
export function seriesKey(name: string): string {
  const plain = name
    .replace(/[\p{Extended_Pictographic}\u{FE0F}“”"'«»]/gu, "")
    .split(/\s[-–]\s?|[-–]\s|\s[-–]/)[0]
    .replace(/\(.*$/, "")
    .replace(/\b(19|20)\d{2}\b/g, "")
    .trim()
    .toLowerCase();
  return plain.length >= 4 ? plain : "";
}

export function stageOf(name: string): string {
  return name.match(/\b([IVX]+|\d+)\s*\.?\s*posms/i)?.[1] ?? "";
}

export type SeriesGroup = { key: string; title: string; stages: Tournament[] };

/** Series Valters played two or more stages of, stages oldest first. */
export function seriesGroups(tournaments: Tournament[]): SeriesGroup[] {
  const groups = new Map<string, Tournament[]>();
  for (const tournament of tournaments) {
    const key = seriesKey(tournament.name);
    if (!key || tournament.points == null) continue;
    groups.set(key, [...(groups.get(key) ?? []), tournament]);
  }
  return [...groups.entries()]
    .filter(([, rows]) => rows.length >= 2)
    .map(([key, rows]) => {
      const stages = [...rows].sort((a, b) => ((a.startDate || a.endDate) < (b.startDate || b.endDate) ? -1 : 1));
      const title = stages[0].name.replace(/[“”"]/g, "").split(/\s?[-–]\s/)[0].replace(/[\p{Extended_Pictographic}\u{FE0F}]/gu, "").trim();
      return { key, title, stages };
    });
}

/** Where Valters would stand now with `extra` more points, from everyone's current points. */
export function projectedPlace(field: number[], mine: number, extra: number): { from: number; to: number } {
  const target = mine + extra;
  let others = [...field];
  const own = others.findIndex((points) => Math.abs(points - mine) < 0.01);
  if (own >= 0) others = [...others.slice(0, own), ...others.slice(own + 1)];
  const ahead = others.filter((points) => points > target + 0.01).length;
  const level = others.filter((points) => Math.abs(points - target) < 0.01).length;
  return { from: ahead + 1, to: ahead + level + 1 };
}

/** Rough length of one game from the time control ("10 min + 5 s"): both clocks, about 40 moves. */
export function gameMinutes(timeControl: string): number | null {
  const base = Number(timeControl.match(/(\d+)\s*(?:min|minūt)/i)?.[1] ?? NaN);
  if (!Number.isFinite(base)) return null;
  const increment = Number(timeControl.match(/\+\s*(\d+)\s*(?:s|sek)/i)?.[1] ?? 0);
  return Math.round(2 * base + (2 * 40 * increment) / 60);
}

export type FideStep = { tournament: Tournament; games: number; points: number; total: number; estimate: number | null; change: number | null };

/** The road so far, one rated tournament at a time: its rated games, the running total and the estimate after it. */
export function fideSteps(tournaments: Tournament[], today: string): FideStep[] {
  const rated = tournaments
    .filter((t) => fideRapid(t) && t.games.some((game) => isPlayed(game) && (game.opponentRating ?? 0) > 0))
    .sort((a, b) => ((a.endDate || a.startDate) < (b.endDate || b.startDate) ? -1 : 1));
  return rated.map((tournament, index) => {
    const own = tournament.games.filter((game) => isPlayed(game) && (game.opponentRating ?? 0) > 0);
    const path = fidePath(rated.slice(0, index + 1), today);
    return {
      tournament,
      games: own.length,
      points: own.reduce((sum, game) => sum + (game.score ?? 0), 0),
      total: path.counted.length,
      estimate: path.estimate,
      change: tournament.placing?.ratingChange ?? null,
    };
  });
}

export type ColourOutlook = { white: number; black: number; likely: "white" | "black" | null };

/**
 * Swiss pairings even out colours: more whites so far → black is likely next, and the other way
 * round; with equal counts the colour usually alternates. A guess, said as one.
 */
export function colourOutlook(tournament: Tournament): ColourOutlook | null {
  // Pairing rules count only games actually played: byes and forfeits leave the colour history alone.
  const games = [...tournament.games].filter((game) => game.color !== "unknown" && !game.unplayed).sort((a, b) => a.round - b.round);
  if (!games.length) return null;
  const white = games.filter((game) => game.color === "white").length;
  const black = games.length - white;
  const last = games.at(-1)!.color;
  const likely = white > black ? "black" : black > white ? "white" : last === "white" ? "black" : "white";
  return { white, black, likely };
}

export type YearInNumbers = {
  year: string;
  tournaments: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  points: number;
  percent: number;
  bestPlace: number | null;
  /** The opponent met most often this year (at least twice), with Valters's points against them. */
  rival: { name: string; games: number; points: number } | null;
  /** Rapid games against FIDE-rated opponents (the first-rating path). */
  ratedGames: number;
};

/** The year in numbers: tournaments that ended that year, games actually played, finished places only. */
export function yearInNumbers(tournaments: Tournament[], year: string, today: string): YearInNumbers | null {
  const inYear = tournaments.filter((t) => (t.endDate || t.startDate).startsWith(year));
  const games = inYear.flatMap((t) => t.games.filter(isPlayed));
  if (!games.length) return null;
  const count = (result: Game["result"]) => games.filter((game) => game.result === result).length;
  const points = games.reduce((sum, game) => sum + (game.score ?? 0), 0);
  const byName = new Map<string, Game[]>();
  for (const game of games) {
    const key = foldName(game.opponent);
    byName.set(key, [...(byName.get(key) ?? []), game]);
  }
  // Equal counts go by name, as in the page's list of frequent opponents.
  const top = [...byName.values()].filter((rows) => rows.length >= 2).sort((a, b) => b.length - a.length || a[0].opponent.localeCompare(b[0].opponent, "lv"))[0];
  return {
    year,
    tournaments: inYear.filter((t) => t.games.some(isPlayed)).length,
    played: games.length,
    wins: count("win"),
    draws: count("draw"),
    losses: count("loss"),
    points,
    percent: Math.round((points / games.length) * 100),
    bestPlace: bestPlace(inYear, today),
    rival: top ? { name: top[0].opponent, games: top.length, points: top.reduce((sum, game) => sum + (game.score ?? 0), 0) } : null,
    ratedGames: inYear.filter(fideRapid).flatMap((t) => t.games.filter((game) => isPlayed(game) && (game.opponentRating ?? 0) > 0)).length,
  };
}
