import { test } from "node:test";
import assert from "node:assert/strict";
import { dayStatus, isBye, parseResult, parsePlayerCard, parseRoundClock, parseRoundDate, personName, rigaInstant, parseRoundPairing, parseTournamentMeta, pendingGameFromCard, rigaToday } from "../src/lib/chess/parse";
import { paceOf, scopedDossier, scoreRate } from "../src/lib/chess/stats";
import { dossier, fixture } from "./helpers";
import { buildDossier, countParticipants, parseSearchResults } from "../src/lib/chess/parse";

test("saved HTML: results, colors and FIDE identities survive extra row attributes", () => {
  const card = parsePlayerCard(fixture("player-card"));
  assert.equal(card.games.length, 3); assert.equal(card.games[0].opponentFideId, "12345678");
  assert.deepEqual(card.games.map(g => g.result), ["win", "draw", "unknown"]);
  assert.deepEqual(card.games.map(g => g.color), ["white", "black", "white"]);
  assert.equal(pendingGameFromCard(card, "tnr1.aspx")?.round, 3);
});
test("pending games never inflate played totals, opponent meetings or color rates", () => {
  const data = dossier(); assert.equal(data.totals.games, 2); assert.equal(data.totals.pending, 1);
  assert.equal(data.totals.score, 1.5); assert.equal(data.opponents.find(o => o.name.includes("Kalniņš"))?.games, 0);
  assert.equal(scoreRate(data.tournaments[0].games), 75);
  assert.equal(scoreRate(data.tournaments[0].games.filter(g => g.color === "white")), 100);
});
test("multi-day dates distinguish an active tournament from an upcoming one", () => {
  const meta = parseTournamentMeta(fixture("tournament"));
  assert.equal(meta.startDate, "2026-10-23"); assert.equal(meta.eventDate, "2026-10-25");
  assert.equal(dayStatus(meta.eventDate, "2026-10-24", meta.startDate), "live");
  assert.equal(dayStatus(meta.eventDate, "2026-10-22", meta.startDate), "upcoming");
  assert.equal(dayStatus(meta.eventDate, "2026-10-26", meta.startDate), "past");
});
test("round clock is the scheduled start, pairing maps white/black and pending state", () => {
  assert.equal(parseRoundClock(fixture("round")), "12:30");
  const white = parseRoundPairing(fixture("round"), "1", 3, "https://chess-results.com/tnr1.aspx");
  assert.equal(white?.color, "white"); assert.equal(white?.opponent, "Kalniņš, Roberts"); assert.equal(white?.pending, true);
  assert.equal(parseRoundPairing(fixture("round"), "2", 3, "url")?.color, "black");
});
test("challenge/changed HTML is rejected rather than accepted as an empty history", () => {
  assert.throws(() => parsePlayerCard("<html><title>Access denied</title></html>"));
  assert.throws(() => parseTournamentMeta("<html><title>Access denied</title></html>"));
});
test("shared filter scope changes all totals and opponents consistently", () => {
  const data = scopedDossier(dossier(), []); assert.equal(data.totals.games, 0); assert.equal(data.opponents.length, 0);
  assert.equal(paceOf("Blitz 5 min + 3 sec"), "blitz"); assert.equal(paceOf("15 min + 10 sec"), "rapid");
  assert.equal(paceOf("90 min + 30 sec"), "classical"); assert.equal(paceOf(""), "unknown");
});
test("Riga midnight is independent of server timezone", () => {
  assert.equal(rigaToday(new Date("2026-10-23T22:00:00Z")), "2026-10-24");
});
test("an intact player heading cannot hide a missing nonempty game table",()=>{
  const html=fixture("player-card").replace(/<table>\s*<tr data-test[\s\S]*?<\/table>/,"<table>changed layout</table>");
  assert.throws(()=>parsePlayerCard(html), /Partiju tabula/);
});
test("an archived tournament with deliberately hidden details still permits loading its games",()=>{
  const meta=parseTournamentMeta(fixture('archived-tournament'));
  assert.equal(meta.detailsHidden,true);assert.equal(meta.eventDate,'');assert.equal(meta.roundsScheduled,null);
  assert.throws(()=>parseTournamentMeta('<title>Unexpected proxy page</title>'));
});
test("FIDE pace boundaries: 10 min is blitz, 60 min is standard, plain minutes are not rapid", () => {
  assert.equal(paceOf("10 min"), "blitz"); assert.equal(paceOf("11 min"), "rapid");
  assert.equal(paceOf("50 min + 10 sec"), "classical"); assert.equal(paceOf("60 min"), "classical");
  assert.equal(paceOf("90 minutes + 30 seconds"), "classical");
});
test("a year/pace filter keeps opponent game counts to played games only", () => {
  const data = dossier(); const scoped = scopedDossier(data, data.tournaments);
  assert.equal(scoped.opponents.find(o => o.name.includes("Kalniņš"))?.games, 0);
  assert.equal(scoped.opponents.find(o => o.name.includes("Kalniņš"))?.pending, 1);
  assert.deepEqual(scoped.totals, data.totals);
});
test("bye names are recognized in every source language", () => {
  for (const name of ["brīvs", "bye", " Spielfrei "]) assert.equal(isBye(name), true);
  assert.equal(isBye("Byers, Anna"), false);
});
test("round start is read with its date and converted from Riga time", () => {
  assert.equal(parseRoundDate(fixture("round")), "2026-10-24");
  assert.equal(rigaInstant("2026-10-24", "12:30"), Date.parse("2026-10-24T09:30:00Z"));
  assert.equal(rigaInstant("2026-12-24", "12:30"), Date.parse("2026-12-24T10:30:00Z"));
  assert.equal(rigaInstant("2026-10-24", ""), null);
  assert.equal(personName("Kalniņš, Roberts Aleksandrs"), "Roberts Aleksandrs Kalniņš");
  assert.equal(personName("bye"), "bye");
});
test("a tournament without any result yet has no place and no points", () => {
  const card = parsePlayerCard(fixture("player-card"));
  card.games = card.games.map(g => ({ ...g, result: "unknown" as const, score: null, resultRaw: "" }));
  const data = buildDossier({ hits: parseSearchResults(fixture("search")), cards: [card], metas: [parseTournamentMeta(fixture("tournament"))], nextGames: [null], today: "2026-10-20", fetchedAt: "2026-10-20T09:00:00Z", fideId: "11662255" });
  assert.equal(data.tournaments[0].rank, null); assert.equal(data.tournaments[0].points, null);
  assert.equal(data.totals.tournaments, 0); assert.equal(data.totals.bestRank, null);
});
test("forfeits keep their points but are not played games; byes are not opponents", () => {
  const card = parsePlayerCard(fixture("player-card"));
  card.games[0] = { ...card.games[0], resultRaw: "+", result: "win", score: 1 };
  card.games[1] = { ...card.games[1], opponent: "bye", resultRaw: "½", result: "draw", score: 0.5 };
  const data = buildDossier({ hits: parseSearchResults(fixture("search")), cards: [card], metas: [parseTournamentMeta(fixture("tournament"))], nextGames: [null], today: "2026-10-24", fetchedAt: "2026-10-24T09:00:00Z", fideId: "11662255" });
  assert.equal(data.tournaments[0].games[0].unplayed, "forfeit"); assert.equal(data.tournaments[0].games[1].unplayed, "bye");
  assert.equal(data.totals.games, 0); assert.equal(data.totals.wins, 0); assert.equal(data.totals.tournaments, 1);
  assert.equal(data.opponents.some(o => o.name === "bye"), false);
  const forfeited = data.opponents.find(o => o.meetings.some(g => g.unplayed === "forfeit"));
  assert.equal(forfeited?.games, 0); assert.equal(forfeited?.wins, 0);
  assert.equal(scoreRate(data.tournaments[0].games), null);
});
test("a bye (real chess-results markup) is a credited point, not a game to play, and does not hold the next round", () => {
  const card = parsePlayerCard(fixture("bye-card"));
  const bye = card.games.find((g) => g.round === 5)!;
  assert.equal(bye.score, 1); assert.equal(bye.result, "win"); assert.equal(bye.opponent, "bye");
  assert.equal(pendingGameFromCard(card, "tnr1.aspx"), null);
  const seat = parseRoundPairing(fixture("bye-round"), "11", 5, "url");
  assert.equal(seat?.pending, false); assert.equal(seat?.opponent, "brīvs"); assert.equal(seat?.opponentTitle, "");
  const data = buildDossier({ hits: parseSearchResults(fixture("search")), cards: [card], metas: [parseTournamentMeta(fixture("tournament"))], nextGames: [null], today: "2026-10-24", fetchedAt: "2026-10-24T09:00:00Z", fideId: "11662255" });
  const games = data.tournaments[0].games;
  assert.equal(games.find((g) => g.round === 5)?.unplayed, "bye");
  assert.equal(data.opponents.some((o) => o.name === "bye"), false);
  assert.equal(data.totals.games, 2); // the bye is not a played game
});
test("bye results in other spellings", () => {
  for (const [raw, score] of [["- 1", 1], ["-½", 0.5], ["- 0", 0], ["+ 1", 1]] as const) assert.equal(parseResult(raw).score, score, raw);
  assert.equal(parseResult("-").score, 0); assert.equal(parseResult("0-1").score, 0);
});
test("live pairing and ranking pages (CRg rows, header columns, encoded links) are read", () => {
  const white = parseRoundPairing(fixture("round-live"), "11", 6, "url");
  assert.equal(white?.color, "white"); assert.equal(white?.board, 17); assert.equal(white?.pending, true);
  assert.equal(white?.opponent, "Liepa, Leons"); assert.equal(white?.opponentSnr, "30"); assert.equal(white?.opponentTitle, "III");
  assert.equal(white?.opponentPoints, 2); assert.equal(white?.opponentRating, 1350); assert.equal(white?.opponentFed, "EST");
  const black = parseRoundPairing(fixture("round-live"), "4", 6, "url");
  assert.equal(black?.color, "black"); assert.equal(black?.opponent, "Kalns, Kārlis"); assert.equal(black?.opponentSnr, "12");
  assert.equal(parseRoundClock(fixture("round-live")), "18:30");
  assert.equal(countParticipants(fixture("standings-live")), 3);
  assert.equal(parsePlayerCard(fixture("bye-card")).games.find((g) => g.round === 6)?.opponentSnr, "30");
});
test("the round number on a pairing page is read, so another round's page is not mistaken for it", async () => {
  const { parseRoundNumber } = await import("../src/lib/chess/parse");
  assert.equal(parseRoundNumber(fixture("round-live")), 6);
  assert.equal(parseRoundNumber("<html><title>x</title></html>"), null);
});

// Real pages from other organizers (names replaced), 2026-11/12: other pairing and card layouts.
for (const [label, note] of [
  ["tukums", "header row marked CRng1b, no Gr column"],
  ["junior", "no start-number columns, 8 cells per row"],
] as const) {
  test(`pairing page and card agree on another organizer's layout (${note})`, () => {
    const card = parsePlayerCard(fixture(`corpus-${label}-card`));
    const sum = card.games.reduce((total, game) => total + (game.score ?? 0), 0);
    assert.equal(sum, card.points, "card points equal the sum of its results");
    const game = card.games.find((row) => row.round === 2)!;
    const seat = parseRoundPairing(fixture(`corpus-${label}-round`), "1", 2, "url", card.name);
    assert.ok(seat, "Valters's seat is found");
    assert.equal(seat.opponent, game.opponent, "a normal game is not read as a bye");
    assert.equal(seat.board, game.board);
    assert.equal(seat.color, game.color);
    assert.equal(seat.pending, false);
  });
}

test("a seat is found by name when the page has neither start numbers nor links", () => {
  const card = parsePlayerCard(fixture("corpus-junior-card"));
  const html = fixture("corpus-junior-round").replace(/<a [^>]*>([^<]*)<\/a>/g, "$1");
  const seat = parseRoundPairing(html, "1", 2, "url", card.name);
  assert.equal(seat?.opponent, card.games.find((row) => row.round === 2)?.opponent);
});

test("round-robin card (no board column) and its all-rounds pairing page", () => {
  const card = parsePlayerCard(fixture("corpus-rr-card"));
  assert.equal(card.games.length, 14);
  assert.equal(card.games.reduce((total, game) => total + (game.score ?? 0), 0), card.points);
  assert.ok(card.games.every((game) => game.board === 0 && /[A-Za-zĀ-ž]/.test(game.opponent)), "opponent names, not ratings");
  assert.equal(card.games[0].unplayed ?? (card.games[0].opponent === "bye" ? "bye" : ""), "bye");
  const round2 = card.games.find((row) => row.round === 2)!;
  const seat = parseRoundPairing(fixture("corpus-rr-round"), "1", 2, "url", card.name);
  assert.equal(seat?.opponent, round2.opponent, "the wanted round, not round 1 at the top of the page");
  assert.equal(seat?.color, round2.color);
  assert.equal(parseRoundPairing(fixture("corpus-rr-round"), "1", 1, "url", card.name)?.opponent, "brīvs");
});

test("shortTournamentName drops quotes and the date, wherever the organiser wrote it", async () => {
  const { displayTournamentName, shortTournamentName } = await import("../src/lib/chess/parse");
  assert.equal(shortTournamentName("“Build Your Dreams”- 3. posms (28.11.2026)"), "Build Your Dreams- 3. posms");
  assert.equal(shortTournamentName("Toms Kantāns Blitz - III sporta klase un augstāk 19.12.2026."), "Toms Kantāns Blitz - III sporta klase un augstāk");
  // Real names from chess-results' list of Latvian tournaments.
  for (const [name, short] of [
    ["Junioru Kauss - III - 2027 (02.-03.01.27) 3.sp.kl.", "Junioru Kauss - III - 2027 3.sp.kl."],
    ["Junioru Kauss - III - 2026 (21.–22.11.26) - 3.sp.kl.", "Junioru Kauss - III - 2026 - 3.sp.kl."],
    ["Junioru Kauss - V - 2026.(19.-20.12.26). iesācēji", "Junioru Kauss - V - 2026. iesācēji"],
    ["Pranamat Academy 90+30 (15.-17.01.2027, 21.-24.01.2027)", "Pranamat Academy 90+30"],
    ["2027. gada janvāra Latvijas jaunatnes šaha attīstības līga III sporta klasēm (24.01.)", "2027. gada janvāra Latvijas jaunatnes šaha attīstības līga III sporta klasēm"],
    ["Iesildīšanās Cēsīm 2027 (rapid un klasika) 12.01- 09.02.2027.", "Iesildīšanās Cēsīm 2027 (rapid un klasika)"],
    ["NM Vijas Rozlapas 85th anniversary rapid tournament -2027 09-10.01.2027.", "NM Vijas Rozlapas 85th anniversary rapid tournament -2027"],
    ["Vecrīgas Ziemas kauss klasiskajā šahā 2026 (27.-30.12)", "Vecrīgas Ziemas kauss klasiskajā šahā 2026"],
    ["Mārupes Valsts ģimnāzijas šaha turnīrs 09.01.2027. B grupa", "Mārupes Valsts ģimnāzijas šaha turnīrs B grupa"],
    ["I. Lūša piemiņas tempošaha turnīrs 29.11", "I. Lūša piemiņas tempošaha turnīrs"],
    // Numbers that are not dates stay.
    ["Ātrā šaha turnīrs Rēzekne 2026, 12.posms", "Ātrā šaha turnīrs Rēzekne 2026, 12.posms"],
    ["Rīgas 49.vidusskolas 3. atklātais čempionāts šahā", "Rīgas 49.vidusskolas 3. atklātais čempionāts šahā"],
    ["Ziemas Šaha harmonija - 2027-I III sporta klases", "Ziemas Šaha harmonija - 2027-I III sporta klases"],
    ["Šaha harmonija -II 2026 IV", "Šaha harmonija -II 2026 IV"],
  ]) assert.equal(shortTournamentName(name), short, name);
  assert.equal(displayTournamentName("“Build Your Dreams”- 3.sp. kl. klasif. turnīrs - IV posms (19.12.2026)"), "“Build Your Dreams”- 3.sp. kl. klasif. turnīrs - IV posms");
  assert.equal(displayTournamentName("(19.12.2026)"), "(19.12.2026)", "never an empty title");
});

test("a tournament's days: one date, both dates, both years when they differ", async () => {
  const { formatDates } = await import("../src/lib/chess/parse");
  assert.equal(formatDates("2026-12-19", "2026-12-19"), "19.12.2026");
  assert.equal(formatDates("", "2026-12-19"), "19.12.2026");
  assert.equal(formatDates("2027-02-06", "2027-02-07"), "06.02.–07.02.2027");
  assert.equal(formatDates("2026-12-30", "2027-01-03"), "30.12.2026–03.01.2027");
});

test("compactTournamentName keeps the stage and drops the class qualifier", async () => {
  const { compactTournamentName } = await import("../src/lib/chess/parse");
  assert.equal(compactTournamentName("Build Your Dreams- 3.sp. kl. klasif. turnīrs - IV posms"), "Build Your Dreams · IV posms");
  assert.equal(compactTournamentName("Build Your Dreams- 4.sp.kl. klasifikācijas turnīrs - I posms"), "Build Your Dreams · I posms");
  assert.equal(compactTournamentName("SmartCup 2026 - I posms (D turnīrs - iesācēji)"), "SmartCup 2026 · I posms (D turnīrs · iesācēji)");
  assert.equal(compactTournamentName("LŠF 2026. gada finālturnīrs – C grupa (III sporta klases)"), "LŠF 2026. gada finālturnīrs – C grupa");
  assert.equal(compactTournamentName("Riga Junior Chess Challenge 2026 V - A turnīrs (III sporta klase)"), "Riga Junior Chess Challenge 2026 V · A turnīrs");
  assert.equal(compactTournamentName("“Build Your Dreams”- 3. posms (28.11.2026)"), "Build Your Dreams · 3. posms");
  assert.equal(compactTournamentName("Junioru Kauss - III - 2027 (02.-03.01.27) 3.sp.kl."), "Junioru Kauss · III · 2027");
  assert.equal(compactTournamentName("Ziemas Šaha harmonija - 2027-I III sporta klases"), "Ziemas Šaha harmonija · 2027-I");
  assert.equal(compactTournamentName("Klasifikācijas turnīrs ZVĢ 3. sp.kl. 16.05.2027."), "Klasifikācijas turnīrs ZVĢ");
  assert.equal(compactTournamentName("2027. gada janvāra Latvijas jaunatnes šaha attīstības līga III sporta klasēm (24.01.)"), "2027. gada janvāra Latvijas jaunatnes šaha attīstības līga");
  // The class stays where the name would not make sense without it.
  assert.equal(compactTournamentName("Toms Kantāns Blitz - III sporta klase un augstāk 19.12.2026."), "Toms Kantāns Blitz · III sporta klase un augstāk");
  assert.equal(compactTournamentName("Toms Kantāns – Blitz - Iesācēji un IV sporta klase"), "Toms Kantāns – Blitz · Iesācēji un IV sporta klase");
  assert.equal(compactTournamentName("Latvijas kauss līdz 3. sporta klasei Drosminieku kauss 2027"), "Latvijas kauss līdz 3. sporta klasei Drosminieku kauss 2027");
});
