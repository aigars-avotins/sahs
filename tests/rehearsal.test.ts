import { test } from "node:test";
import assert from "node:assert/strict";
import { isNight } from "../src/lib/chess/parse";
import { clock, riga, tournament, world, type Event, type Request } from "./rehearsal";

const SATURDAY = "2027-02-06", SUNDAY = "2027-02-07";
const TIMES = ["15:15", "16:00", "16:45", "17:30"];
const MINUTE = 60_000;
const weekend = (options: Partial<Parameters<typeof tournament>[0]> = {}) =>
  tournament({
    id: "900001",
    name: "Izdomātais kauss - 2027-I III sporta klases (06.-07.02.2027)",
    rounds: [SATURDAY, SUNDAY].flatMap((day) => TIMES.map((time): [string, string] => [day, time])),
    script: [1, 1, 0, 1, 0.5, 1, 0, 1],
    ...options,
  });
/** One finished in December, so the site knows a player with a history. */
const december = (id = "900000") => tournament({ id, name: "Izdomātais Ziemassvētku kauss (III sporta klase)", rounds: [["2026-12-12", "10:00"], ["2026-12-12", "11:00"]], script: [1, 0] });

/** The messages of a playing day. */
const dayOf = (rounds: number[], last: string) => ["Šodien turnīrs", ...rounds.flatMap((round) => ["Nākamā partija", `${round}. kārtas rezultāts`]), last];

/** Every place the page showed is the one after the last finished round, the shared one, or marked as temporary. */
function checkPlaces(looks: Awaited<ReturnType<typeof world>>["looks"], event: Event) {
  const seen = { exact: 0, shared: 0, temporary: 0 };
  for (const { at, dossier } of looks) {
    const shown = dossier.tournaments.find((item) => item.id === event.id);
    if (!shown || at < riga(SATURDAY, "00:00")) continue;
    const when = new Intl.DateTimeFormat("lv", { timeZone: "Europe/Riga", dateStyle: "short", timeStyle: "medium" }).format(at);
    const round = Math.max(0, ...shown.games.filter((game) => game.score != null).map((game) => game.round));
    if (!round) {
      assert.deepEqual([shown.rank, shown.placing], [null, null], `${when}: no place before the first result`);
      continue;
    }
    if (shown.provisional) { seen.temporary++; assert.equal(shown.placing, null, when); continue; }
    const truth = event.truth(round, Date.parse(dossier.fetchedAt));
    assert.ok(shown.placing, `${when}: a finished round has its list`);
    assert.deepEqual([shown.placing.points, shown.placing.from, shown.placing.to], [truth.points, truth.from, truth.to], `${when}: everyone with the same points after round ${round}`);
    if (shown.rank == null) seen.shared++;
    else { seen.exact++; assert.equal(shown.rank, truth.rank, `${when}: place after round ${round}`); }
  }
  return seen;
}

test("a weekend nobody watches: every message once, by day, with the right place, and few requests", async () => {
  const event = weekend();
  let broken = false;
  clock.now = riga("2027-02-01", "12:00");
  const w = await world({
    events: [event, december()],
    // Of the three tournaments added by hand (config.ts) two do not exist here and one has no player
    // card: they answer with an error all weekend.
    others: [december("1332728")],
    fail: (request) => {
      if (request.id === "1332728" && request.kind === "art9") return 404;
      // chess-results is down when the first morning's look comes…
      if (request.at >= riga(SATURDAY, "07:00") && request.at < riga(SATURDAY, "07:03")) return 500;
      // …and the page of the last round fails once, right after his last game.
      if (!broken && request.kind === "art2" && request.round === 8 && request.at > riga(SUNDAY, "17:48")) return (broken = true) && 500;
      return 0;
    },
  });
  await w.visit();
  await w.subscribe();
  // The page was last opened two days before the start.
  await w.runTo(riga("2027-02-04", "20:30"), [riga("2027-02-04", "20:00")]);
  assert.equal(w.pushes.length, 0, "nothing new before the weekend");
  const before = w.requests.length;
  await w.runTo(riga("2027-02-08", "12:00"));

  assert.deepEqual(w.pushes.map((push) => push.title), [...dayOf([1, 2, 3, 4], "Dienas kopsavilkums"), ...dayOf([5, 6, 7, 8], "Turnīrs beidzies")]);
  assert.ok(broken, "the last round's page did fail");
  for (const push of w.pushes) assert.equal(isNight(push.at), false, `${push.title} at night`);
  const [first, second] = w.pushes.filter((push) => push.title === "Šodien turnīrs");
  assert.ok(first.at < riga(SATURDAY, "07:10") && second.at < riga(SUNDAY, "07:15"), "the morning note comes in the morning");
  assert.match(first.body, /^Izdomātais kauss · 2027-I · 1\. kārta 15:15 · šodien 4 kārtas · Šaha nams\.$/);
  assert.match(w.pushes.at(-1)!.body, new RegExp(`^5½ no 8 · ${event.truth(8).rank}\\. vieta no 30`), "the final place, not the one while others still played");
  // A pairing and a result reach the phone within two minutes, also right after a slow stretch.
  for (const [title, moments] of [["Nākamā partija", event.plan.map((round) => round.paired)], ["rezultāts", event.plan.map((round) => riga(round.day, round.time) + 18 * MINUTE)]] as const) {
    const late = w.pushes.filter((push) => push.title.endsWith(title)).map((push, i) => (push.at - moments[i]) / MINUTE);
    assert.ok(late.every((minutes) => minutes >= 0 && minutes < 2), `${title}: ${late.map((minutes) => minutes.toFixed(1))} min`);
  }
  for (const push of w.pushes) assert.equal(push.ttl, /partija|rezultāts/.test(push.title) ? 3600 : 43_200, push.title);

  const seen = checkPlaces(w.looks, event);
  assert.ok(seen.exact > 100 && seen.temporary > 10, JSON.stringify(seen));
  assert.equal(seen.shared, 0, "with a phone the list is read before the next round starts");
  // Even with those three failing, the source is not asked much more often than play itself needs.
  assert.ok(w.requests.length - before < 2500, `${w.requests.length - before} requests to chess-results`);
});

test("visitors at odd moments, no phone: never a place mixed from two rounds", async () => {
  for (const seed of [2, 3]) {
    const event = weekend({ seed });
    clock.now = riga("2027-02-05", "12:00");
    const w = await world({ events: [event, december()] });
    await w.visit();
    // First opened in the middle of round 3, when chess-results has no tiebreaks for round 2 any more.
    const visits = [riga(SATURDAY, "16:58"), riga(SATURDAY, "16:59"), riga(SATURDAY, "17:10"), riga(SATURDAY, "17:26"), riga(SATURDAY, "20:00"), riga(SUNDAY, "11:00"), riga(SUNDAY, "15:40"), riga(SUNDAY, "17:50"), riga(SUNDAY, "18:20")];
    await w.runTo(riga(SUNDAY, "21:00"), visits.flatMap((at) => [at, at + 40_000]));
    const seen = checkPlaces(w.looks, event);
    assert.ok(seen.shared > 0 && seen.exact > 0 && seen.temporary > 0, JSON.stringify(seen));
    assert.equal(w.pushes.length, 0);
  }
});

test("entered overnight, and chess-results fails at 07:00: the day is not missed", async () => {
  const down = (request: Request) => request.at >= riga(SATURDAY, "07:00") && request.at < riga(SATURDAY, "07:03");
  const cases: Array<[string, (request: Request) => boolean, number]> = [
    ["the search fails, and an old list of his tournaments is used", down, 500],
    ["chess-results refuses", down, 503],
    // The search gives only the last day; that the event starts today is on its own page.
    ["the tournament's page fails", (request) => down(request) && request.kind === "page", 500],
  ];
  for (const [what, hit, status] of cases) {
    const event = weekend({ entered: riga(SATURDAY, "01:00") });
    let failed = 0;
    clock.now = riga("2027-02-01", "12:00");
    const w = await world({ events: [event, december()], fail: (request) => (hit(request) ? (failed++, status) : 0) });
    await w.visit();
    await w.subscribe();
    // Somebody opens the page after midnight, when he is not in the list yet.
    await w.runTo(riga(SATURDAY, "20:00"), [riga(SATURDAY, "00:05")]);
    assert.deepEqual(w.pushes.map((push) => push.title), dayOf([1, 2, 3, 4], "Dienas kopsavilkums"), what);
    assert.ok(failed > 0 && w.pushes[0].at < riga(SATURDAY, "07:20"), what);
  }
});

test("a result the arbiter corrects: the place never comes from the list before the correction", async () => {
  // Minutes after the list was read: a list that disagrees with his card is due sooner than others.
  const corrected = riga(SATURDAY, "18:12"), readable = riga(SATURDAY, "18:24");
  const event = weekend({ correction: { round: 4, at: corrected, score: 0.5 } });
  clock.now = riga(SATURDAY, "12:00");
  let failed = 0;
  // The list cannot be read for a while after the correction, so the old one is all there is.
  const w = await world({ events: [event, december()], fail: (request) => (request.kind === "art1" && request.id === event.id && request.at > corrected && request.at < readable ? (failed++, 500) : 0) });
  await w.visit();
  await w.runTo(riga(SATURDAY, "19:15"), Array.from({ length: 240 }, (_, i) => riga(SATURDAY, "15:10") + i * MINUTE));
  const shown = w.looks.map((look) => ({ at: look.at, fetchedAt: Date.parse(look.dossier.fetchedAt), ...look.dossier.tournaments.find((item) => item.id === event.id)! })).filter((item) => item.at > riga(SATURDAY, "18:10"));
  assert.ok(failed > 0, "the list was asked for and failed");
  assert.deepEqual([shown[0].points, shown[0].placing?.points], [3, 3], "before the correction");
  for (const { at, points, placing } of shown) if (placing) assert.equal(placing.points, points, new Date(at).toISOString());
  assert.ok(shown.some((item) => item.points === 2.5 && !item.placing), "meanwhile no list at all");
  for (const { at, placing } of shown.filter((item) => item.at > readable + 20 * MINUTE)) assert.equal(placing?.points, 2.5, new Date(at).toISOString());
  // The place itself is right all along: without the list it comes from his card.
  for (const { at, rank, fetchedAt } of shown) assert.equal(rank, event.truth(4, fetchedAt).rank, new Date(at).toISOString());
});

test("coming tournaments: also those outside the latest uploads; one failed page takes nothing away", async () => {
  const one = (id: string, name: string, day: string) => tournament({ id, name, rounds: [[day, "10:00"]], script: [1] });
  const near = one("900002", "Izdomātā līga III sporta klasēm (24.01.)", "2027-01-24");
  const far = one("900003", "Izdomātais pavasara kauss 3. sp.kl.", "2027-05-16");
  const shy = one("900004", "Izdomātais marta kauss 3.sp.kl.", "2027-03-06");
  const hour = 60 * MINUTE;
  const start = clock.now = riga("2026-12-28", "10:00");
  let failed = 0;
  const old = december();
  const w = await world({
    events: [old],
    others: [near, far, shy],
    // `near` was announced weeks ago: only the list's own filter shows it.
    list: { latest: [far, shy, { id: "900005", name: "Izdomātais kauss IV sporta klasēm" }], later: [near, far] },
    fail: (request) => {
      if (request.kind !== "page") return 0;
      if (request.id === "900004") return request.at < start + 1.5 * hour ? 500 : 0;
      // Its page is read again after 12 hours, and that fails.
      return request.id === "900002" && request.at > start + 12 * hour && request.at < start + 13 * hour ? (failed++, 500) : 0;
    },
  });
  const listed = () => w.looks.at(-1)!.dossier.upcoming.map((item) => item.startDate);
  await w.visit();
  assert.deepEqual(listed(), ["2027-01-24", "2027-05-16"], "the page of the third one cannot be read yet");
  const hourly = Array.from({ length: 72 }, (_, i) => start + (i + 1) * 61 * MINUTE);
  await w.runTo(start + 4 * hour, hourly);
  assert.deepEqual(listed(), ["2027-01-24", "2027-03-06", "2027-05-16"], "asked again within hours, not half a day later");
  w.looks.length = 0;
  await w.runTo(start + 72 * hour, hourly.filter((at) => at > clock.now));
  assert.ok(w.looks.length > 60 && failed > 0, `${w.looks.length} looks, ${failed} failures`);
  for (const look of w.looks) assert.equal(look.dossier.upcoming.length, 3, new Date(look.at).toISOString());
  assert.equal(w.requests.filter((request) => request.kind === "page" && request.id === old.id).length, 1, "the page of a tournament long over is read once");
});
