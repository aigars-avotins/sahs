import { mkdir, rm, writeFile } from "node:fs/promises";
import { dossier } from "./helpers";
import { emptyState, POLICY } from "../src/lib/chess/coordinator.server";
import { rigaToday } from "../src/lib/chess/parse";
const data = dossier();
// A real-world-length name: layouts must truncate it, not widen the page.
data.tournaments[0].name = "Rīgas turnīrs - “Build Your Dreams” 3.sp. kl. klasifikācijas turnīrs - 3. posms (ātrspēle)";
data.fetchedAt = new Date().toISOString();
data.tournaments[0].nextGame = {round:3,board:1,color:"white",opponent:"Kalniņš, Roberts Aleksandrs",opponentTitle:"",opponentRating:1450,opponentFed:"LAT",opponentPoints:2,url:"https://chess-results.com/tnr1.aspx",startsAt:"12:30",startsOn:rigaToday()};
// New sections (2026-12): shared place, timetable, opponent's day, upcoming tournaments; long texts on purpose.
const today = rigaToday();
data.tournaments[0].placing = { from: 27, to: 32, tied: 6, points: data.tournaments[0].points, tiebreaks: [{ label: "Buhholcs bez vājākā", value: "24,5" }, { label: "Buhholcs (2. variants)", value: "26,5" }, { label: "Progresīvais punktu skaits", value: "9" }], ratingChange: null, ownClass: "III", field: [6, 5.5, 5, 5, 4.5, 4, 4, 3, 3, 3, 2.5, 2, 1, 0] };
data.tournaments[0].schedule = Array.from({ length: 8 }, (_, index) => ({ round: index + 1, date: today, time: `${16 + Math.floor(index / 2)}:${index % 2 ? "30" : "00"}` }));
data.tournaments[0].fideRated = true;
data.tournaments[0].nextGame!.oppDay = { points: 2, games: [{ round: 1, opponent: "Bērziņš-Ozoliņš, Jānis Pēteris", result: "win", color: "black" }, { round: 2, opponent: "Kalniņa, Anna", result: "draw", color: "white" }] };
data.upcoming = [{ id: "999", name: "“Build Your Dreams”- 3.sp. kl. klasifikācijas turnīrs - IV posms (19.12.2026) ar ļoti garu nosaukumu", url: "https://chess-results.com/tnr999.aspx?lan=1", startDate: "2099-12-19", endDate: "2099-12-19", location: "Monika Centrum Hotels telpās, Elizabetes ielā 21, Rīgā.", timeControl: "Rapid · 10 min + 5 s", rounds: 8, fideRated: true }];
const state = emptyState(); state.policy = POLICY; state.nextAllowedAt = Date.now() + 24 * 60 * 60_000; /* no real chess-results requests during a test run */ state.snapshot = {ok:true,dossier:data,stale:false,warning:null};
data.today = rigaToday();
await mkdir(".cache/visual",{recursive:true});await writeFile(".cache/visual/source-v2.json",JSON.stringify(state));
// A lock left by a stopped dev server would make it answer with the stored snapshot as is.
await rm(".cache/visual/source.lock",{recursive:true,force:true});
