import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers";
import { parseFederationList, parsePlacing, parseSchedule, parseTournamentMeta } from "../src/lib/chess/parse";
import { classOfName } from "../src/lib/chess/insights";
import { bestPlace, byeFlip, currentClass, dpFor, fidePath, gameMinutes, nextClassStep, normFor, normWithByes, officialPlace, projectedPlace, roundNorm, seriesGroups, seriesKey, stageOf } from "../src/lib/chess/progress";
import type { Game, Tournament } from "../src/lib/chess/types";

test("ranking list: shared place, named tiebreaks, own class and every player's points", () => {
  const placing = parsePlacing(fixture("ranking-live"), "Avotins, Valters", "11", true)!;
  assert.equal(placing.from, 27);
  assert.equal(placing.to, 32);
  assert.equal(placing.tied, 6);
  // The official place after tiebreaks is the single place to show (shared image, series table).
  assert.equal(placing.rank, 30);
  assert.equal(officialPlace({ rank: null, placing } as unknown as Tournament), 30);
  assert.equal(placing.points, 3);
  assert.equal(placing.ownClass, "III");
  assert.deepEqual(placing.tiebreaks.map((tb) => tb.label), ["Buhholcs bez vājākā", "Buhholcs (2. variants)", "Progresīvais punktu skaits"]);
  assert.equal(placing.tiebreaks[0].value, "24,5");
  assert.equal(placing.field?.length, 37);
  assert.equal(parsePlacing(fixture("ranking-live"), "Avotins, Valters", "11", false)?.field, null);
});

test("playing schedule, FIDE-rated flag and the federation's tournament list", () => {
  const rows = parseSchedule(fixture("schedule"));
  assert.equal(rows.length, 8);
  assert.deepEqual(rows[0], { round: 1, date: "2026-11-28", time: "16:00" });
  assert.equal(rows[7].time, "19:30");
  assert.equal(parseTournamentMeta(fixture("tournament-rated")).fideRated, true);
  const list = parseFederationList(fixture("federation"));
  assert.ok(list.length >= 40);
  const next = list.find((row) => row.id === "1467052")!;
  assert.equal(next.kind, "Rp");
  assert.equal(classOfName(next.name), "3. sporta klase");
  assert.equal(classOfName("Riga Junior Chess Challenge 2026 V - A turnīrs (III sporta klase)"), "3. sporta klase");
  assert.equal(classOfName("Latvijas jaunatnes šaha attīstības līga  IV sporta klasēm"), "4. sporta klase");
  assert.equal(classOfName("Junioru Kauss - V - 2026.(19.-20.12.26). iesācēji"), "Iesācēji");
});

test("LŠF rounding: to the nearest half point, .25 and .75 up", () => {
  assert.equal(roundNorm(4.2), 4);
  assert.equal(roundNorm(5.25), 5.5);
  assert.equal(roundNorm(6), 6);
  assert.equal(roundNorm(5.6), 5.5);
  assert.equal(roundNorm(6.75), 7);
});

function game(round: number, score: number | null, extra: Partial<Game> = {}): Game {
  const result = score == null ? "unknown" : score === 1 ? "win" : score === 0 ? "loss" : "draw";
  return {
    round, board: round, opponent: `Pretinieks${round}, A`, opponentTitle: "", opponentRating: null, opponentFed: "LAT", opponentClub: "",
    opponentPoints: null, result, resultRaw: score == null ? "" : String(score), score, color: "white", tournamentId: "t", tournamentName: "", tournamentDate: "", location: "",
    ...extra,
  };
}

function tournament(name: string, scores: Array<number | null>, extra: Partial<Tournament> = {}): Tournament {
  const games = scores.map((score, index) => game(index + 1, score));
  return {
    id: name, name, url: "", playerUrl: "", startDate: "2026-09-26", endDate: "2026-09-26", rank: 5, rounds: null, fieldSize: 37, club: "", fed: "LAT",
    points: games.reduce((sum, row) => sum + (row.score ?? 0), 0), performance: null, startingRank: null, birthYear: "", location: "", timeControl: "",
    organizer: "", lastUpdate: "", roundsScheduled: scores.length, partial: false, awaitingPairing: false, nextGame: null, standings: null, placing: null,
    schedule: [], fideRated: false, games, ...extra,
  };
}

test("class norms: 75% in a IV class tournament, half a point short, first place, and a running tournament", () => {
  const short = normFor(tournament("“Build Your Dreams”- 4.sp. kl. klasif. turnīrs - I posms", [0, 0, 1, 1, 1, 1, 1, 0.5]))!;
  assert.equal(short.target, "III");
  assert.equal(short.needed, 6);
  assert.equal(short.met, false);
  assert.equal(short.shortBy, 0.5);
  const met = normFor(tournament("X 4.sp.kl.", [1, 1, 1, 0, 1, 0, 1, 1]))!;
  assert.equal(met.met, true);
  const first = normFor(tournament("X 3.sp.kl.", [1, 1, 0.5, 0.5, 1, 0, 1, 0.5], { rank: 1 }))!;
  assert.equal(first.target, "II");
  assert.equal(first.met, true, "first place meets the norm below 75%");
  const live = normFor(tournament("X 3.sp.kl.", [1, 1, 1, 1, null, null, null, null]))!;
  assert.equal(live.remaining, 4);
  assert.equal(live.toGo, 2);
  assert.equal(live.possible, true);
  const beginners = normFor(tournament("Turnīrs iesācējiem", [1, 0, 1, 0, 1, 0, 1]))!;
  assert.equal(beginners.target, "IV");
  assert.equal(beginners.needed, 4, "60% of 7 = 4.2 rounds to 4");
  assert.equal(beginners.met, true);
  const forfeit = tournament("X 4.sp.kl.", [1, 1, 1, 1, 1, 0, 0, 1]);
  forfeit.games[0].unplayed = "forfeit";
  assert.equal(normFor(forfeit)!.played, 7, "a forfeit win does not count for the norm");
  assert.equal(nextClassStep("III")?.target, "II");
  assert.deepEqual(currentClass([{ ...forfeit, placing: { from: 1, to: 1, tied: 1, points: 6, tiebreaks: [], ratingChange: null, ownClass: "III", field: null } }]), { label: "III", source: "list" });
});

test("FIDE first rating: zero first event disregarded, 1800 hypothetical draws, 5 games, 1400 floor", () => {
  const rated = (id: string, end: string, rows: Array<[number, number]>) =>
    tournament(id, rows.map(([score]) => score), {
      endDate: end, fideRated: true,
      games: rows.map(([score, rating], index) => game(index + 1, score, { opponentRating: rating })),
    });
  const first = rated("a", "2026-11-28", [[0, 1405], [0, 1424]]);
  const path = fidePath([first], "2026-12-01");
  assert.equal(path.counted.length, 0);
  assert.equal(path.disregarded.length, 2);
  assert.equal(path.needed, 5);
  const second = rated("b", "2026-12-19", [[1, 1500], [0.5, 1600], [0, 1700], [1, 1400], [1, 1450]]);
  const later = fidePath([first, second], "2026-12-20");
  assert.equal(later.counted.length, 5);
  // Ra = (1500+1600+1700+1400+1450+3600)/7 = 1607.1; p = (3.5+1)/7 = 0.64 → dp 102 → 1709.
  assert.equal(later.estimate, 1709);
  assert.equal(later.published, true);
  assert.equal(dpFor(0.25), -193);
  assert.equal(dpFor(1), 800);
});

test("place with one more win, game length, series", () => {
  assert.deepEqual(projectedPlace([5, 5, 4, 3, 3, 3, 2, 1], 3, 1), { from: 3, to: 4 });
  assert.equal(gameMinutes("Rapid · 10 minūtes partijai katram dalībniekam + 5 sekundes par katru izdarīto gājienu"), 27);
  assert.equal(gameMinutes(""), null);
  assert.equal(seriesKey("“Build Your Dreams”- 3.sp. kl. klasif. turnīrs - III posms (28.11.2026)"), "build your dreams");
  assert.equal(stageOf("“Build Your Dreams”- 3.sp. kl. klasif. turnīrs - III posms (28.11.2026)"), "III");
  const groups = seriesGroups([
    tournament("“Build Your Dreams”- 4.sp. kl. klasif. turnīrs - I posms (26.09.2026)", [1, 1]),
    tournament("“Build Your Dreams”- 3.sp. kl. klasif. turnīrs - II posms (24.10.2026)", [1, 0], { startDate: "2026-10-24", endDate: "2026-10-24" }),
    tournament("Šahatons 2026- D", [1, 0]),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].title, "Build Your Dreams");
  assert.equal(groups[0].stages.length, 2);
});

test("a bye is left out of the norm; the other reading is shown only where it changes the outcome", () => {
  const short = tournament("X 4.sp.kl.", [1, 1, 1, 1, 0, 1, 1]);
  short.games[6].unplayed = "bye";
  const norm = normFor(short)!;
  assert.equal(norm.played, 6);
  assert.equal(norm.met, false, "6 games: below the 7-game minimum");
  const other = byeFlip(short, norm)!;
  assert.equal(other.played, 7);
  assert.equal(other.met, true, "counted as a game: 6 of 7, 5.5 needed");
  const clear = tournament("X 4.sp.kl.", [1, 1, 1, 1, 1, 1, 0, 1]);
  clear.games[7].unplayed = "bye";
  assert.equal(byeFlip(clear, normFor(clear)!), null, "met either way");
  const running = tournament("X 4.sp.kl.", [1, 1, 1, 1, 0, 1, null, null]);
  running.games[5].unplayed = "bye";
  assert.equal(byeFlip(running, normFor(running)!), null, "not decided yet");
  assert.equal(normWithByes(tournament("X 4.sp.kl.", [1, 1, 1, 1, 1, 1, 1])), null, "no bye");
});

test("best place uses the official place, never the better end of a shared one", () => {
  const shared = { from: 3, to: 10, tied: 8, points: 4, tiebreaks: [], ratingChange: null, ownClass: "", field: null };
  const alone = { ...shared, from: 2, to: 2, tied: 1 };
  assert.equal(officialPlace(tournament("A", [1], { rank: 4, placing: shared })), 4);
  assert.equal(officialPlace(tournament("B", [1], { rank: null, placing: alone })), 2);
  assert.equal(officialPlace(tournament("C", [1], { rank: null, placing: shared })), null, "3.–10. without the official place");
  assert.equal(officialPlace(tournament("D", [1], { rank: 0, placing: null })), null);
  assert.equal(bestPlace([tournament("A", [1], { rank: 4, placing: shared }), tournament("C", [1], { rank: null, placing: shared })]), 4);
  assert.equal(bestPlace([tournament("C", [1], { rank: null, placing: shared })]), null);
});
