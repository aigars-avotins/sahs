import { test } from "node:test";
import assert from "node:assert/strict";
import { allRoundsDone, daySummaries, entries, shouldWatch } from "../src/lib/chess/alerts";
import { ACTIVE_TTL, FINISH_TTL, refreshInterval } from "../src/lib/chess/coordinator.server";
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

test("what could not be read is asked for again in 15 min, not in an hour: a coming tournament's page, the search", () => {
  const d = withRounds(0, 7);
  Object.assign(d.tournaments[0], { partial: true, awaitingPairing: false, startDate: "2026-10-25", endDate: "2026-10-26" });
  assert.equal(refreshInterval(d, noon), 15 * 60_000);
  // Only its last day is known until its page is read: no message with a wrong date.
  assert.deepEqual(entries(d), []);
  assert.equal(entries({ ...d, tournaments: [{ ...d.tournaments[0], partial: false }] }).length, 1);
  const quiet = withRounds(7, 7);
  Object.assign(quiet.tournaments[0], { startDate: "2026-10-10", endDate: "2026-10-10" });
  assert.equal(refreshInterval(quiet, noon), 60 * 60_000);
  assert.equal(refreshInterval({ ...quiet, searchFailed: true }, noon), 15 * 60_000);
  assert.equal(refreshInterval({ ...withRounds(3, 7), searchFailed: true }, noon), 30_000, "a running tournament keeps its own pace");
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

test("phone order and wording: result first, bye left out, the last result folded into the day summary", async () => {
  const { announcements, toSend, pairingMessages } = await import("../src/lib/chess/alerts");
  const d = withRounds(7, 7);
  const t = d.tournaments[0];
  t.games[6] = { ...t.games[6], opponent: "Ozols, Pēteris", color: "black" };
  t.games[2] = { ...t.games[2], opponent: "bye", unplayed: "bye" };
  const all = announcements(d);
  assert.ok(!all.some((m) => m.key.startsWith("res|") && m.round === 3), "a bye is not a result push");
  const sent = toSend(all);
  assert.equal(sent.filter((m) => m.kind === "result" && m.round === 7).length, 0, "no separate last result");
  const day = sent.find((m) => m.kind === "day")!;
  assert.equal(day.title, "Turnīrs beidzies");
  assert.match(day.body, /^7\. kārta: Uzvara pret Pēteris Ozols \(melnie\)\. 7 no 7/);
  assert.equal(sent.findIndex((m) => m.kind === "day"), sent.length - 1);
  // A result already sent earlier stays sent: the summary alone has no result line.
  assert.doesNotMatch(toSend(all.filter((m) => m.kind === "day"))[0].body, /kārta:/);

  const live = withRounds(2, 7);
  const lt = live.tournaments[0];
  lt.schedule = [{ round: 3, date: live.today, time: "14:30" }];
  lt.games[0] = { ...lt.games[0], opponent: "Kalniņa, Anna" };
  lt.nextGame = { round: 3, board: 4, color: "white", opponent: "Kalniņa, Anna", opponentTitle: "", opponentRating: null, opponentFed: "", opponentPoints: 1.5, url: "", startsAt: "14:30", startsOn: live.today };
  const order = announcements(live).map((m) => m.kind);
  assert.deepEqual(order.slice(-2), ["result", "pairing"], "the result comes before the next pairing");
  assert.match(announcements(live).find((m) => m.kind === "result" && m.round === 2)!.body, /Nākamā kārta ap 14:30\.$/);
  assert.equal(pairingMessages(live)[0].body, "4. galds, baltie, sākums 14:30. Pret Anna Kalniņa (iepriekš 1 no 1, 1½ p.).");
});

test("FIDE: only rapid counts for the first rapid rating; year in numbers counts played games", async () => {
  const { fideRapid, fideSteps, yearInNumbers } = await import("../src/lib/chess/progress");
  assert.equal(fideRapid({ fideRated: true, timeControl: "Rapid · 10 min + 5 s", name: "" }), true);
  assert.equal(fideRapid({ fideRated: true, timeControl: "Blitz · 3 min + 2 s", name: "" }), false);
  assert.equal(fideRapid({ fideRated: true, timeControl: "", name: "Christmas Blitz 2026" }), false);
  assert.equal(fideRapid({ fideRated: true, timeControl: "", name: "Build Your Dreams" }), true);
  assert.equal(fideRapid({ fideRated: false, timeControl: "Rapid", name: "" }), false);
  const d = withRounds(4, 7);
  const t = d.tournaments[0];
  Object.assign(t, { fideRated: true, timeControl: "Rapid · 10 min + 5 s" });
  t.games = t.games.map((game, index) => ({ ...game, opponentRating: index < 3 ? 1500 : null, score: index === 0 ? 0 : 1, result: index === 0 ? "loss" : "win" }));
  const blitz = structuredClone(t);
  Object.assign(blitz, { id: "b", timeControl: "Blitz · 3 min + 2 s" });
  const steps = fideSteps([t, blitz], d.today);
  assert.equal(steps.length, 1, "the blitz event is not on the rapid path");
  assert.deepEqual([steps[0].games, steps[0].points, steps[0].total], [3, 2, 3]);
  const year = yearInNumbers(d.tournaments, d.today.slice(0, 4), d.today)!;
  assert.deepEqual([year.played, year.wins, year.losses, year.percent, year.bestPlace], [4, 3, 1, 75, null], "a running tournament has no best place yet");
  assert.equal(yearInNumbers(d.tournaments, "1999", d.today), null);
});

test("between the days of a longer event, before the next pairing: checks every 10 min, not 30 s", async () => {
  const { QUIET_TTL } = await import("../src/lib/chess/coordinator.server");
  const d = withRounds(3, 7);
  const t = d.tournaments[0];
  Object.assign(t, { startDate: "2026-10-17", endDate: "2026-10-31", schedule: [{ round: 4, date: "2026-10-31", time: "10:00" }] });
  assert.equal(refreshInterval(d, noon), QUIET_TTL);
  t.schedule.push({ round: 4, date: d.today, time: "13:00" });
  assert.equal(refreshInterval(d, noon), ACTIVE_TTL, "a round today in an hour: every 30 s");
});

test("outside the day's rounds: checks every 10 min; every 3 min while only other boards play", async () => {
  const { PROVISIONAL_TTL, QUIET_TTL } = await import("../src/lib/chess/coordinator.server");
  const d = withRounds(0, 4);
  const t = d.tournaments[0];
  Object.assign(t, { startDate: d.today, endDate: "2026-10-25", schedule: [
    { round: 1, date: d.today, time: "15:00" }, { round: 2, date: d.today, time: "16:00" },
    { round: 3, date: "2026-10-25", time: "15:00" }, { round: 4, date: "2026-10-25", time: "16:00" },
  ] });
  const at = (clock: string) => Date.parse(`2026-10-24T${clock}:00+03:00`);
  assert.equal(refreshInterval(d, at("13:29")), QUIET_TTL, "more than 90 min before round 1");
  assert.equal(refreshInterval(d, at("13:31")), ACTIVE_TTL, "round 1 may be paired any minute");
  const scored = withRounds(2, 4).tournaments[0].games;
  t.games = scored.slice(0, 1);
  assert.equal(refreshInterval(d, at("13:00")), ACTIVE_TTL, "started earlier than the timetable says");
  assert.equal(refreshInterval(d, at("15:50")), ACTIVE_TTL, "between the rounds");
  t.games = scored;
  t.provisional = true;
  assert.equal(refreshInterval(d, at("16:40")), PROVISIONAL_TTL, "his last game of the day is over, others still play");
  t.provisional = false;
  assert.equal(refreshInterval(d, at("16:50")), QUIET_TTL, "the next round is tomorrow");
  t.nextGame = { round: 3, board: 2, color: "white", opponent: "Ozols, Pēteris", opponentTitle: "", opponentRating: null, opponentFed: "", opponentPoints: 1, url: "", startsAt: "18:00", startsOn: d.today };
  assert.equal(refreshInterval(d, at("16:55")), ACTIVE_TTL, "an extra round today after all");
  t.nextGame = null; t.schedule = [];
  assert.equal(refreshInterval(d, at("13:00")), ACTIVE_TTL, "without a timetable the day is unknown");
});

test("a failed optional page waits before it is asked again; a needed one is left to the coordinator", async () => {
  const { SourceCoordinator, ACTIVE_TTL: active } = await import("../src/lib/chess/coordinator.server");
  let clock = noon;
  let saved: any;
  const asked: string[] = [];
  const fetcher = (async (url: string) => (asked.push(url), new Response("x", { status: 500 }))) as unknown as typeof fetch;
  const coordinator = new SourceCoordinator({ read: async () => saved && structuredClone(saved), write: async (s) => { saved = structuredClone(s); } }, fetcher, () => clock, async (ms) => { clock += ms; });
  const job = async (source: any) => {
    await source.memo("oppday:1:5:3", 7 * 86_400_000, () => source.request("https://chess-results.com/opp"), { optional: true }).catch(() => null);
    return { ok: true as const, dossier: dossier(), stale: false, warning: null };
  };
  await coordinator.load(job);
  clock += active + 1;
  await coordinator.load(job);
  assert.equal(asked.length, 1, "not again 30 s later");
  clock += 15 * 60_000;
  await coordinator.load(job);
  assert.equal(asked.length, 2, "again after 15 min");
});

test("tournament morning: wake at 07:00, a morning note before the first result, a new entry once", async () => {
  const { morningWake, morningNotes, entries } = await import("../src/lib/chess/alerts");
  const d = withRounds(0, 7);
  const t = d.tournaments[0];
  Object.assign(t, { startDate: "2026-10-25", endDate: "2026-10-25", location: "Rīgas Šaha skola, Rīga", schedule: [] });
  assert.equal(morningWake(d.today, noon), Date.parse("2026-10-25T05:00:00Z"), "07:00 in Riga the next morning (summer time ended that night)");
  assert.equal(morningWake(d.today, Date.parse("2026-10-24T02:00:00Z")), Date.parse("2026-10-24T04:00:00Z"), "at 05:00: the same morning");
  assert.equal(entries(d)[0].title, "Valters pieteikts");
  assert.match(entries(d)[0].body, /25\.10\.2026 · 7 kārtas\.$/);
  Object.assign(t, { startDate: d.today, endDate: d.today, schedule: [{ round: 1, date: d.today, time: "10:00" }, { round: 2, date: d.today, time: "11:00" }] });
  assert.equal(entries(d).length, 0, "started: no longer news");
  assert.match(morningNotes(d)[0].body, /1\. kārta 10:00 · šodien 2 kārtas · Rīgas Šaha skola\.$/);
  t.games = withRounds(1, 7).tournaments[0].games;
  assert.equal(morningNotes(d).length, 0, "after the first result it is no longer morning news");
});

test("calendar feed and Latvian counts", async () => {
  const { calendarFeed } = await import("../src/lib/calendar");
  const { plural } = await import("../src/lib/chess/parse");
  const ics = calendarFeed(withRounds(3, 7));
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /X-WR-CALNAME:Valtera šaha turnīri/);
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"), "every line ends with CRLF, the last one too");
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 1);
  const { fold, calendarRoute } = await import("../src/lib/calendar");
  const long = "SUMMARY:LŠF 2026. gada finālturnīrs – C grupa (III sporta klases) – ļoti garš nosaukums ar garumzīmēm";
  const folded = fold(long);
  assert.ok(folded.split("\r\n").every((line) => new TextEncoder().encode(line).length <= 75), "no line over 75 bytes");
  assert.equal(folded.replace(/\r\n /g, ""), long, "unfolding gives the line back");
  const broken = { CHESS_CACHE: { idFromName: () => ({}) as DurableObjectId, get: () => ({ fetch: async () => { throw new Error("down"); } }) } };
  assert.equal((await calendarRoute(new Request("https://saha.kalns.eu/calendar.ics"), broken))?.status, 503, "a failing cache answers 'later', not 500");
  assert.deepEqual([1, 11, 21, 2].map((n) => plural(n, "partija", "partijas")), ["partija", "partijas", "partija", "partijas"]);
});

test("the last round counts as finished only when every board has a result", async () => {
  const { roundFinished } = await import("../src/lib/chess/parse");
  const head = `<table class="CRs1"><tr class="CRng1b"><td>Bo.</td><td>No.</td><td></td><td>White</td><td>Rtg</td><td>Pts.</td><td>Result</td><td>Pts.</td><td></td><td>Black</td><td>Rtg</td><td>No.</td></tr>`;
  const row = (result: string, black = "Bērziņš, Jānis") => `<tr class="CRg1"><td>1</td><td>3</td><td></td><td>Ozols, Kārlis</td><td>1500</td><td>4</td><td>${result}</td><td>4</td><td></td><td>${black}</td><td>1400</td><td>9</td></tr>`;
  assert.equal(roundFinished(`${head}${row("1 - 0")}${row("½ - ½")}</table>`, 8), true);
  assert.equal(roundFinished(`${head}${row("1 - 0")}${row("")}</table>`, 8), false);
  // A bye row has no result and must not keep the round open.
  assert.equal(roundFinished(`${head}${row("1 - 0")}${row("", "bye")}</table>`, 8), true);
  assert.equal(roundFinished(`<p>nav</p>`, 8), null);
});
