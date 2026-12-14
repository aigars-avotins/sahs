import { safeStorage } from "../storage";
import { formatPoints, isBye, personName } from "./parse";
import { allRoundsDone, normFor } from "./progress";

export { allRoundsDone };
import type { Dossier, NextGame } from "./types";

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
      (tournament.endDate === dossier.today && !allRoundsDone(tournament)),
  );
}

export type Announcement = { key: string; title: string; body: string; tag?: string };

/**
 * Each round's result as soon as it is in, for those not watching the page: the result, the opponent
 * and the running score. Only tournaments on today and only today's rounds (by the timetable; without
 * one, every round of a tournament on today), so a deploy never re-sends old rounds as news.
 * The score is part of the key: a corrected result is sent again.
 */
export function roundResults(dossier: Dossier): Announcement[] {
  const today = dossier.today;
  return dossier.tournaments.flatMap((tournament) => {
    if (!tournament.endDate || (tournament.startDate || tournament.endDate) > today || tournament.endDate < today) return [];
    const dated = new Map(tournament.schedule.map((row) => [row.round, row.date]));
    const scored = [...tournament.games].filter((game) => game.score != null).sort((a, b) => a.round - b.round);
    const latest = scored.at(-1)?.round;
    let running = 0;
    return scored.flatMap((game) => {
      running += game.score ?? 0;
      const day = dated.get(game.round);
      if (day && day !== today) return [];
      const outcome = game.result === "win" ? "Uzvara" : game.result === "draw" ? "Neizšķirts" : game.result === "loss" ? "Zaudējums" : `${formatPoints(game.score)} p.`;
      const colour = game.color === "white" ? "baltie" : game.color === "black" ? "melnie" : "";
      const what = isBye(game.opponent)
        ? `Brīvā kārta: ${formatPoints(game.score)} p.`
        : game.unplayed === "forfeit"
          ? `${outcome} bez spēles pret ${personName(game.opponent)}.`
          : `${outcome} pret ${personName(game.opponent)}${colour ? ` (${colour})` : ""}.`;
      const place = game.round === latest ? tournament.rank ?? tournament.placing?.rank ?? null : null;
      const total = `Tagad ${formatPoints(running)} no ${game.round}${place ? ` · pašlaik ${place}. vieta` : ""}.`;
      return [{
        key: `res|${tournament.id}|${game.round}|${game.score}`,
        title: `${game.round}. kārtas rezultāts`,
        body: `${what} ${total}`,
        tag: "valters-result",
      }];
    });
  });
}

/**
 * After the day's last round has a result: one summary (points, place, and on the last day the norm).
 * The day's rounds come from the timetable; without one, only the end of the whole tournament counts.
 */
export function daySummaries(dossier: Dossier): Announcement[] {
  const today = dossier.today;
  return dossier.tournaments.flatMap((tournament) => {
    if (!tournament.endDate || (tournament.startDate || tournament.endDate) > today || tournament.endDate < today) return [];
    const scored = new Set(tournament.games.filter((game) => game.score != null).map((game) => game.round));
    const todays = tournament.schedule.filter((row) => row.date === today).map((row) => row.round);
    const finished = allRoundsDone(tournament);
    const dayDone = todays.length > 0 && todays.every((round) => scored.has(round)) && !tournament.nextGame?.startsOn?.startsWith(today);
    if (!finished && !dayDone) return [];
    const rounds = tournament.roundsScheduled ?? scored.size;
    const place = tournament.rank ?? tournament.placing?.rank ?? null;
    const parts = [`${formatPoints(tournament.points ?? 0)} no ${finished ? rounds : scored.size}${finished ? "" : ` (${rounds} kārtas)`}`];
    if (place) parts.push(`${finished ? "" : "pašlaik "}${place}. vieta${tournament.fieldSize ? ` no ${tournament.fieldSize}` : ""}`);
    const norm = finished ? normFor(tournament) : null;
    if (norm?.possible || norm?.met) parts.push(norm.met ? `${norm.target} klases norma izpildīta!` : `${norm.target} klases normai pietrūka ${formatPoints(norm.shortBy ?? 0)}`);
    return [{
      key: `day|${tournament.id}|${today}`,
      title: finished ? "Turnīrs beidzies" : "Dienas kopsavilkums",
      body: parts.join(" · ") + ".",
      tag: "valters-day",
    }];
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

export function pairingTitle(key: string): string {
  return isBye(key.split("|").slice(4).join("|")) ? "Brīva kārta" : "Nākamā partija";
}

export function pairingBody(key: string): string {
  const [, round, board, color, ...name] = key.split("|");
  const piece = color === "white" ? "baltie" : color === "black" ? "melnie" : "krāsa nav zināma";
  const opponent = name.join("|");
  if (isBye(opponent)) return `${round}. kārtā brīva kārta: pretinieka nav, partija nav jāspēlē.`;
  const table = board && board !== "0" ? `${board}. galds` : `${round}. kārta`;
  return `${table}, ${piece}. pret ${personName(opponent)}`;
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

