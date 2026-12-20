import { safeStorage } from "../storage";
import { colorWord, compactTournamentName, formatDate, formatPoints, isBye, meetings, personName, resultWord, rigaInstant } from "./parse";
import { allRoundsDone, normFor } from "./progress";

export { allRoundsDone };
import type { Dossier, Game, NextGame, Tournament } from "./types";

export const ALERT_KEY = "valters-alerts";
const SEEN_KEY = "valters-next-seen";

export function pairingKeys(dossier: Dossier): string[] {
  return dossier.tournaments.flatMap((tournament) => {
    const next = tournament.nextGame;
    if (!next) return [];
    return [pairingKey(tournament.id, next)];
  });
}

function pairingKey(tournamentId: string, next: NextGame): string {
  return [tournamentId, next.round, next.board, next.color, next.opponent].join("|");
}

export function shouldWatch(dossier: Dossier): boolean {
  return dossier.tournaments.some(
    (tournament) =>
      tournament.nextGame != null ||
      tournament.awaitingPairing ||
      tournament.provisional ||
      (tournament.endDate === dossier.today && !allRoundsDone(tournament)),
  );
}

/**
 * pairing: next opponent; result: one round's result; day: end of the day or of the tournament;
 * morning: a tournament day begins; entry: Valters is entered in a new tournament.
 */
export const ANNOUNCEMENT_KINDS = ["pairing", "result", "day", "morning", "entry"] as const;
export type AnnouncementKind = (typeof ANNOUNCEMENT_KINDS)[number];
export type Announcement = { key: string; kind: AnnouncementKind; title: string; body: string; tag: string; tournamentId: string; round?: number; line?: string };

/** The tags the phone groups by: a result never replaces the pairing still on screen. */
export const TAGS: Record<AnnouncementKind, string> = { pairing: "valters-next", result: "valters-result", day: "valters-day", morning: "valters-day", entry: "valters-entry" };

function nextDay(iso: string): string {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** 07:00 in Riga on the start day of a tournament that starts today or tomorrow, if still ahead. */
export function morningWake(dossier: Dossier, now: number): number | null {
  const days = [dossier.today, nextDay(dossier.today)];
  const times = dossier.tournaments
    .filter((t) => days.includes(t.startDate || t.endDate))
    .map((t) => rigaInstant(t.startDate || t.endDate, "07:00"))
    .filter((at): at is number => at != null && at > now);
  return times.length ? Math.min(...times) : null;
}

/**
 * The morning of a tournament day, before any of the day's rounds has a result: where and when.
 * Without a timetable only the first day counts.
 */
export function morningNotes(dossier: Dossier): Announcement[] {
  const today = dossier.today;
  return dossier.tournaments.flatMap((tournament): Announcement[] => {
    if (!onToday(tournament, today)) return [];
    const todays = tournament.schedule.filter((row) => row.date === today).sort((a, b) => a.round - b.round);
    if (!todays.length && (tournament.startDate || tournament.endDate) !== today) return [];
    const rounds = todays.length ? todays.map((row) => row.round) : null;
    const started = tournament.games.some((game) => game.score != null && (!rounds || rounds.includes(game.round)));
    if (started) return [];
    const first = todays[0];
    const parts = [compactTournamentName(tournament.name)];
    if (first) parts.push(`${first.round}. kārta${first.time ? ` ${first.time}` : ""}`);
    if (todays.length > 1) parts.push(`šodien ${todays.length} kārtas`);
    else if (!todays.length && tournament.roundsScheduled) parts.push(`${tournament.roundsScheduled} kārtas`);
    if (tournament.location) parts.push(tournament.location.split(",")[0].trim());
    return [{ key: `morning|${tournament.id}|${today}`, kind: "morning", title: "Šodien turnīrs", body: parts.join(" · ") + ".", tag: TAGS.morning, tournamentId: tournament.id }];
  });
}

/** A tournament Valters has just been entered in (it appears in his list before it starts). */
export function entries(dossier: Dossier): Announcement[] {
  return dossier.tournaments.flatMap((tournament): Announcement[] => {
    const start = tournament.startDate || tournament.endDate;
    if (!start || start <= dossier.today) return [];
    const days = tournament.endDate && tournament.endDate !== start ? `${formatDate(start).slice(0, 6)}–${formatDate(tournament.endDate)}` : formatDate(start);
    const rounds = tournament.roundsScheduled ? ` · ${tournament.roundsScheduled} kārtas` : "";
    return [{ key: `entry|${tournament.id}`, kind: "entry", title: "Valters pieteikts", body: `${compactTournamentName(tournament.name)} · ${days}${rounds}.`, tag: TAGS.entry, tournamentId: tournament.id }];
  });
}

/**
 * The pairing as a phone says it: board, colour, start time, the opponent with their points so far
 * and Valters's earlier games against them. The page's own notification uses the same text, so the
 * push for the same pairing replaces it quietly.
 */
export function pairingMessages(dossier: Dossier): Announcement[] {
  return dossier.tournaments.flatMap((tournament) => {
    const next = tournament.nextGame;
    if (!next) return [];
    const key = pairingKey(tournament.id, next);
    if (isBye(next.opponent)) {
      return [{ key, kind: "pairing", title: "Brīva kārta", body: `${next.round}. kārtā brīva kārta: pretinieka nav, partija nav jāspēlē.`, tag: TAGS.pairing, tournamentId: tournament.id }];
    }
    const table = next.board > 0 ? `${next.board}. galds` : `${next.round}. kārta`;
    const when = next.startsAt ? `, sākums ${next.startsOn && next.startsOn !== dossier.today ? `${formatDate(next.startsOn).slice(0, 6)} ` : ""}${next.startsAt}` : "";
    const points = next.opponentPoints != null && next.round > 1 ? `, ${formatPoints(next.opponentPoints)} p.` : "";
    const played = meetings(dossier.tournaments, next.opponent);
    const history = played.length ? `iepriekš ${formatPoints(played.reduce((sum, game) => sum + (game.score ?? 0), 0))} no ${played.length}` : "pirmo reizi";
    return [{
      key,
      kind: "pairing",
      title: "Nākamā partija",
      body: `${table}, ${colorWord(next.color)}${when}. Pret ${personName(next.opponent)} (${history}${points}).`,
      tag: TAGS.pairing,
      tournamentId: tournament.id,
    }];
  });
}

/** Today's tournaments only: a deploy or a two-day event never re-sends an old round as news. */
function onToday(tournament: Tournament, today: string): boolean {
  return Boolean(tournament.endDate) && (tournament.startDate || tournament.endDate) <= today && tournament.endDate >= today;
}

/** "Nākamā kārta ap 14:30." from the timetable, when the next round is listed there. */
function nextRoundLine(tournament: Tournament, round: number, today: string): string {
  const row = tournament.schedule.find((item) => item.round === round + 1);
  if (!row?.time) return "";
  return ` Nākamā kārta ${row.date && row.date !== today ? `${formatDate(row.date).slice(0, 6)} ` : "ap "}${row.time}.`;
}

/**
 * Each round's result as soon as it is in, for those not watching the page: the result, the opponent,
 * the running score and when the next round starts. Only today's rounds (by the timetable; without one,
 * every round of a tournament on today). A bye is left out: its pairing notification already said it.
 * The score is part of the key: a corrected result is sent again.
 */
export function roundResults(dossier: Dossier): Announcement[] {
  const today = dossier.today;
  return dossier.tournaments.flatMap((tournament) => {
    if (!onToday(tournament, today)) return [];
    const dated = new Map(tournament.schedule.map((row) => [row.round, row.date]));
    const scored = [...tournament.games].filter((game) => game.score != null).sort((a, b) => a.round - b.round);
    const latest = scored.at(-1)?.round;
    let running = 0;
    return scored.flatMap((game): Announcement[] => {
      running += game.score ?? 0;
      const day = dated.get(game.round);
      if ((day && day !== today) || isBye(game.opponent) || game.unplayed === "bye") return [];
      const line = resultLine(game);
      // While other boards still play the place is not settled: the summary brings the final one.
      const place = game.round === latest && !tournament.provisional ? tournament.rank ?? tournament.placing?.rank ?? null : null;
      const total = `Tagad ${formatPoints(running)} no ${game.round}${place ? ` · pašlaik ${place}. vieta` : ""}.`;
      return [{
        key: `res|${tournament.id}|${game.round}|${game.score}`,
        kind: "result",
        title: `${game.round}. kārtas rezultāts`,
        body: `${line} ${total}${game.round === latest ? nextRoundLine(tournament, game.round, today) : ""}`,
        tag: TAGS.result,
        tournamentId: tournament.id,
        round: game.round,
        line,
      }];
    });
  });
}

function resultLine(game: Game): string {
  const word = resultWord(game.result, game.score);
  const outcome = word.charAt(0).toLocaleUpperCase("lv") + word.slice(1);
  if (game.unplayed === "forfeit") return `${outcome} bez spēles pret ${personName(game.opponent)}.`;
  const colour = game.color === "white" || game.color === "black" ? ` (${colorWord(game.color)})` : "";
  return `${outcome} pret ${personName(game.opponent)}${colour}.`;
}

/**
 * After the day's last round has a result: one summary (points, place, and on the last day the norm).
 * The day's rounds come from the timetable; without one, only the end of the whole tournament counts.
 */
export function daySummaries(dossier: Dossier): Announcement[] {
  const today = dossier.today;
  return dossier.tournaments.flatMap((tournament): Announcement[] => {
    if (!onToday(tournament, today)) return [];
    const scored = new Set(tournament.games.filter((game) => game.score != null).map((game) => game.round));
    const todays = tournament.schedule.filter((row) => row.date === today).map((row) => row.round);
    const finished = allRoundsDone(tournament);
    const dayDone = todays.length > 0 && todays.every((round) => scored.has(round)) && !tournament.nextGame?.startsOn?.startsWith(today);
    // Wait for the other boards: the summary's place must be the final one.
    if ((!finished && !dayDone) || tournament.provisional) return [];
    const rounds = tournament.roundsScheduled ?? scored.size;
    const place = tournament.rank ?? tournament.placing?.rank ?? null;
    const parts = [`${formatPoints(tournament.points ?? 0)} no ${finished ? rounds : scored.size}${finished ? "" : ` (${rounds} kārtas)`}`];
    if (place) parts.push(`${finished ? "" : "pašlaik "}${place}. vieta${tournament.fieldSize ? ` no ${tournament.fieldSize}` : ""}`);
    const norm = finished ? normFor(tournament) : null;
    if (norm?.possible || norm?.met) parts.push(norm.met ? `${norm.target} klases norma izpildīta!` : `${norm.target} klases normai pietrūka ${formatPoints(norm.shortBy ?? 0)}`);
    return [{
      key: `day|${tournament.id}|${today}`,
      kind: "day",
      title: finished ? "Turnīrs beidzies" : "Dienas kopsavilkums",
      body: parts.join(" · ") + ".",
      tag: TAGS.day,
      tournamentId: tournament.id,
    }];
  });
}

/**
 * Everything a refresh may announce, in the order a phone should show it: the morning note, results,
 * then the next pairing, then the day's summary; a new entry last.
 */
export function announcements(dossier: Dossier): Announcement[] {
  return [...morningNotes(dossier), ...roundResults(dossier), ...pairingMessages(dossier), ...daySummaries(dossier), ...entries(dossier)];
}

/**
 * What to send of the new ones. When the day's summary goes out together with the day's last result,
 * the result becomes the summary's first line instead of a second notification with the same numbers.
 */
export function toSend(fresh: Announcement[]): Announcement[] {
  const summaries = new Set(fresh.filter((item) => item.kind === "day").map((item) => item.tournamentId));
  const last = new Map<string, Announcement>();
  for (const item of fresh) if (item.kind === "result" && summaries.has(item.tournamentId)) last.set(item.tournamentId, item);
  return fresh.flatMap((item) => {
    if (item.kind === "result" && last.get(item.tournamentId) === item) return [];
    const folded = item.kind === "day" ? last.get(item.tournamentId) : undefined;
    return [folded ? { ...item, body: `${folded.round}. kārta: ${folded.line} ${item.body}` } : item];
  });
}

export function freshPairings(previous: string | null, current: string[]): string[] {
  if (previous == null) return [];
  const seen = new Set(previous ? previous.split("\n") : []);
  return current.filter((key) => !seen.has(key));
}

export function rememberPairings(keys: string[]) {
  const known = new Set([...(storedPairings()?.split("\n").filter(Boolean) || []), ...keys]);
  safeStorage.set(SEEN_KEY, [...known].slice(-200).join("\n"));
}

export function storedPairings(): string | null {
  return safeStorage.get(SEEN_KEY);
}

export async function showPairingNotification(title: string, body: string) {
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;
  try {
    const ready = navigator.serviceWorker?.ready;
    const registration = ready ? await Promise.race([ready, timeout(1200)]) : null;
    if (registration && "showNotification" in registration) {
      await registration.showNotification(title, {
        body,
        lang: "lv",
        tag: "valters-next",
        icon: "/icon-192.png",
      });
    } else {
      new Notification(title, { body, lang: "lv" });
    }
  } catch {
    try {
      new Notification(title, { body, lang: "lv" });
    } catch {
      return;
    }
  }
  try {
    navigator.vibrate?.([200, 80, 200, 80, 280]);
  } catch {
    /* vibrate is optional */
  }
  playChime();
}

function timeout(ms: number): Promise<null> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(null), ms);
  });
}

let audio: AudioContext | null = null;

export function unlockSound() {
  if (typeof window === "undefined") return;
  const Context = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return;
  audio = audio ?? new Context();
  void audio.resume();
}

export function playChime() {
  if (!audio || audio.state !== "running") return;
  const now = audio.currentTime;
  for (const [offset, frequency] of [
    [0, 523],
    [0.16, 659],
    [0.32, 784],
  ] as const) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = "sine";
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, now + offset);
    gain.gain.exponentialRampToValueAtTime(0.07, now + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.18);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(now + offset);
    osc.stop(now + offset + 0.2);
  }
}

