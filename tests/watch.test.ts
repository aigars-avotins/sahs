import { test } from "node:test";
import assert from "node:assert/strict";
import { allRoundsDone, daySummaries, shouldWatch } from "../src/lib/chess/alerts";
import { ACTIVE_TTL, FINISH_TTL, LIVE_RETRY_MAX, refreshInterval } from "../src/lib/chess/coordinator.server";
import type { Game, Tournament } from "../src/lib/chess/types";
import { dossier } from "./helpers";

const noon = Date.parse("2026-10-24T09:00:00Z"); // 12:00 in Riga

/** The fixture tournament (on 2026-10-24) with a given number of scored rounds out of `scheduled`. */
function withRounds(scored: number, scheduled: number) {
  const d = dossier();
  const t = d.tournaments[0];
  const sample = t.games[0];
  const games: Game[] = Array.from({ length: scored }, (_, index) => ({ ...sample, round: index + 1, score: 1, result: "win", unplayed: undefined }));
  Object.assign(t, { games, points: scored, roundsScheduled: scheduled, nextGame: null, awaitingPairing: scored < scheduled, partial: false } satisfies Partial<Tournament>);
  return d;
}

test("a tournament whose last round has a result is finished, even on its end date", () => {
  assert.equal(allRoundsDone(withRounds(7, 7).tournaments[0]), true);
  assert.equal(allRoundsDone(withRounds(5, 7).tournaments[0]), false);
  const unknown = withRounds(7, 7);
  unknown.tournaments[0].roundsScheduled = null;
  assert.equal(allRoundsDone(unknown.tournaments[0]), false, "without a round count it is not known to be over");
});

test("no watching and no 30 s polling after the last round", () => {
  assert.equal(shouldWatch(withRounds(7, 7)), false);
  assert.equal(refreshInterval(withRounds(7, 7), noon), FINISH_TTL, "late corrections hourly, not every 30 s");
  assert.equal(shouldWatch(withRounds(5, 7)), true, "between rounds: waiting for the next pairing");
  assert.equal(refreshInterval(withRounds(5, 7), noon), ACTIVE_TTL);
});

test("a tournament not fully read yet and not over is retried soon", () => {
  const d = withRounds(0, 7);
  Object.assign(d.tournaments[0], { partial: true, awaitingPairing: false, startDate: "2026-10-25", endDate: "2026-10-26" });
  assert.equal(refreshInterval(d, noon), LIVE_RETRY_MAX);
});

test("one summary after the day's last round, and after the last round of all", () => {
  const day = withRounds(4, 7);
  day.tournaments[0].awaitingPairing = false;
  day.tournaments[0].schedule = [1, 2, 3, 4].map((round) => ({ round, date: "2026-10-24", time: "10:00" })).concat([5, 6, 7].map((round) => ({ round, date: "2026-10-25", time: "10:00" })));
  day.tournaments[0].rank = 3;
  const [summary] = daySummaries(day);
  assert.equal(summary.title, "Dienas kopsavilkums");
  assert.match(summary.body, /^4 no 4 \(7 kārtas\) · pašlaik 3\. vieta/);
  assert.equal(daySummaries(withRounds(3, 7)).length, 0, "rounds still to play today");
  const end = withRounds(7, 7);
  end.tournaments[0].rank = 1;
  const [last] = daySummaries(end);
  assert.equal(last.title, "Turnīrs beidzies");
  assert.match(last.body, /^7 no 7 · 1\. vieta/);
  assert.equal(last.key, `day|${end.tournaments[0].id}|2026-10-24`, "one key per day: sent once");
});

test("colour forecast: more whites → black next; equal → the other colour than last", async () => {
  const { colourOutlook } = await import("../src/lib/chess/progress");
  const d = withRounds(3, 7);
  const t = d.tournaments[0];
  t.games = t.games.map((game, index) => ({ ...game, color: index === 1 ? "black" : "white" }));
  assert.deepEqual(colourOutlook(t), { white: 2, black: 1, likely: "black" });
  t.games = t.games.slice(0, 2);
  assert.equal(colourOutlook(t)?.likely, "white", "1–1 after black: white");
});

test("best place and round totals ignore rounds still to come", async () => {
  const { bestPlace, roundsSoFar } = await import("../src/lib/chess/progress");
  const running = withRounds(1, 7);
  running.tournaments[0].rank = 1;
  assert.equal(bestPlace(running.tournaments, running.today), null, "1st after round 1 is not a season best");
  assert.equal(roundsSoFar(running.tournaments[0], running.today), 1);
  const done = withRounds(7, 7);
  done.tournaments[0].rank = 4;
  assert.equal(bestPlace(done.tournaments, done.today), 4);
  assert.equal(roundsSoFar(done.tournaments[0], done.today), 7);
});

test("each of today's round results is announced once, with the running score", async () => {
  const { roundResults } = await import("../src/lib/chess/alerts");
  const d = withRounds(3, 7);
  const t = d.tournaments[0];
  t.games = t.games.map((game, index) => ({ ...game, result: index === 1 ? "draw" : "win", score: index === 1 ? 0.5 : 1, color: index === 2 ? "black" : "white", opponent: `Ozols${index}, Pēteris` }));
  t.rank = 4;
  const messages = roundResults(d);
  assert.deepEqual(messages.map((m) => m.key), [1, 2, 3].map((round) => `res|${t.id}|${round}|${round === 2 ? 0.5 : 1}`));
  assert.equal(messages[2].title, "3. kārtas rezultāts");
  assert.equal(messages[2].body, "Uzvara pret Pēteris Ozols2 (melnie). Tagad 2½ no 3 · pašlaik 4. vieta.");
  assert.equal(messages[1].body, "Neizšķirts pret Pēteris Ozols1 (baltie). Tagad 1½ no 2.");
  t.schedule = [{ round: 1, date: "2026-10-23", time: "10:00" }, { round: 2, date: "2026-10-24", time: "10:00" }, { round: 3, date: "2026-10-24", time: "12:00" }];
  assert.deepEqual(roundResults(d).map((m) => m.title), ["2. kārtas rezultāts", "3. kārtas rezultāts"], "yesterday's round is not news");
  d.today = "2026-10-26";
  assert.equal(roundResults(d).length, 0, "nothing after the tournament");
});
