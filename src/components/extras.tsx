import { useEffect, useState, type ReactNode } from "react";
import { CalendarPlus, CheckCircle2, ChevronRight, Clock, ExternalLink, Share2, Target } from "lucide-react";
import { colorWord, compactTournamentName, formatDate, formatPoints, pointsText, resultWord, shortTournamentName, isBye, isPlayed, personName, rigaInstant, foldName } from "@/lib/chess/parse";
import { safeStorage } from "@/lib/storage";
import { chessResultsHref } from "@/lib/chess/source-url";
import {
  FIDE_FLOOR,
  FIDE_MIN_GAMES,
  byeFlip,
  currentClass,
  fidePath,
  fideRapid,
  fideSteps,
  gameMinutes,
  nextClassStep,
  normFor,
  officialPlace,
  projectedPlace,
  roundsSoFar,
  seriesGroups,
  stageOf,
  yearInNumbers,
  type NormResult,
} from "@/lib/chess/progress";
import { sportClass } from "@/lib/chess/insights";
import { PLAYER } from "@/lib/chess/config";
import type { Dossier, Game, GameResult, NextGame, Tournament, Upcoming } from "@/lib/chess/types";

const box = "min-w-0 card p-4";

function roundWord(count: number): string {
  return count % 10 === 1 && count % 100 !== 11 ? "kārtas" : "kārtām";
}

/* ---------- 1. Sports class ---------- */

function normSentence(norm: NormResult): string {
  const base = `${norm.target} klases norma: ${norm.percent}% jeb ${formatPoints(norm.needed)} no ${norm.played + norm.remaining}`;
  if (norm.remaining > 0) {
    if (!norm.possible) return `${base}. Šajā turnīrā to vairs nevar izpildīt.`;
    return norm.toGo === 0
      ? `${base}. Jau savākts, atliek nospēlēt visas kārtas.`
      : `${base}. Vajag vēl ${formatPoints(norm.toGo)} no ${norm.remaining} ${roundWord(norm.remaining)}.`;
  }
  if (norm.met) return `${base}. Izpildīta${norm.firstPlace && norm.points < norm.needed ? " ar 1. vietu" : ""}.`;
  if (norm.played + norm.remaining < 7) return `${base}. Par maz partiju (vajag vismaz 7).`;
  return `${base}. Pietrūka ${formatPoints(norm.shortBy)} ${norm.shortBy === 0.5 ? "punkta" : "punktu"}.`;
}

/** Only where counting the bye would flip the outcome: the rules do not say, so the page says so. */
function byeCaveat(tournament: Tournament, norm: NormResult): string {
  const other = byeFlip(tournament, norm);
  if (!other) return "";
  return other.met
    ? "Brīvā kārta te nav ieskaitīta. Ja LŠF to skaita kā partiju, norma ir izpildīta — vērts pajautāt trenerim."
    : "Brīvā kārta te nav ieskaitīta. Ja LŠF to skaita kā partiju, norma nav izpildīta.";
}

/** One line under a tournament: the class norm it offers and how it went. */
export function NormLine({ tournament, light = false }: { tournament: Tournament; light?: boolean }) {
  const norm = normFor(tournament);
  if (!norm || (norm.played === 0 && norm.remaining === 0)) return null;
  const caveat = byeCaveat(tournament, norm);
  return (
    <p className={`text-sm ${light ? "mt-1 text-on-pine" : "mb-2 " + (norm.met ? "text-pine" : "text-muted")}`}>
      {norm.met ? <CheckCircle2 className="mr-1 inline size-4 align-[-3px]" aria-hidden /> : null}
      {normSentence(norm)}
      {caveat ? ` ${caveat}` : ""}
    </p>
  );
}

export function ClassCard({ dossier }: { dossier: Dossier }) {
  const current = currentClass(dossier.tournaments);
  const step = nextClassStep(current.label);
  const norms = dossier.tournaments
    .map((tournament) => ({ tournament, norm: normFor(tournament) }))
    .filter((row): row is { tournament: Tournament; norm: NormResult } => row.norm != null && row.norm.played > 0)
    .slice(0, 6);
  return (
    <section data-reveal className={box}>
      <h3 className="text-xl">Ceļš uz nākamo sporta klasi</h3>
      <p className="mt-1 text-sm">
        {current.label ? (
          <>
            Tagad: <strong>{current.label} sporta klase</strong>
            {current.source === "list" ? " (pēc chess-results turnīra tabulas)" : " (pēc izpildītajām normām)"}.
          </>
        ) : (
          "Sporta klase chess-results vēl nav redzama."
        )}
        {step ? ` Nākamā: ${step.target} klase — ${step.tournamentFor} turnīrā jāsavāc vismaz ${step.percent}% punktu vai jāuzvar turnīrā.` : ""}
      </p>
      {norms.length ? (
        <ul className="mt-3 grid grid-cols-1 gap-2">
          {norms.map(({ tournament, norm }) => (
            <li key={tournament.id} className="flex min-w-0 items-start gap-2 text-sm">
              <span
                aria-hidden
                className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-medium ${norm.met ? "bg-pine text-white" : norm.remaining ? "border border-pine text-pine" : "bg-bg-deep text-muted"}`}
              >
                {norm.target}
              </span>
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 font-medium">{compactTournamentName(tournament.name)}</span>
                <span className="text-muted">
                  {formatDate(tournament.endDate)} · {formatPoints(norm.points)} no {norm.played}
                  {norm.remaining === 0 && tournament.roundsScheduled && norm.played < tournament.roundsScheduled ? " nospēlētām" : ""} · {normSentence(norm).split(". ").slice(1).join(". ")}
                  {byeCaveat(tournament, norm) ? ` ${byeCaveat(tournament, norm)}` : ""}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {norms.length ? (
        <p className="mt-2 text-xs text-muted">Aplītī — klase, ko dod turnīra norma: pilns — izpildīta, ar apmali — turnīrs vēl notiek.</p>
      ) : null}
      <HowCounted>
        Pēc LŠF noteikumiem (2024): normu vērtē tikai klasifikācijas turnīros, Šveices sistēmā vajag vismaz 7 partijas, uzvaras bez spēles
        neskaita, normu noapaļo līdz pusei punkta. Brīvās kārtas noteikumos nav minētas; šeit tās neskaita tāpat kā uzvaras bez spēles, un, ja
        tas mainītu iznākumu, pie turnīra ir piezīme. Klasi piešķir kluba vai sporta skolas vadītājs.
      </HowCounted>
    </section>
  );
}

/**
 * Aktuālais between tournaments: the class and FIDE progress as one line each. The full cards,
 * with every tournament and the rules, are on Statistika.
 */
export function ProgressLines({ dossier, onOpen }: { dossier: Dossier; onOpen: () => void }) {
  const step = nextClassStep(currentClass(dossier.tournaments).label);
  const tries = step
    ? dossier.tournaments
        .map((tournament) => normFor(tournament))
        // Only tries that could count (enough games): too few games is not "missed by 0".
        .filter((norm): norm is NormResult => norm != null && norm.target === step.target && norm.played > 0 && norm.remaining === 0 && norm.possible)
    : [];
  const best = tries.sort((a, b) => b.points - b.needed - (a.points - a.needed))[0];
  let classLine = "";
  if (step) {
    if (!best) classLine = `${step.tournamentFor[0].toUpperCase() + step.tournamentFor.slice(1)} turnīrā vēl nav spēlēts.`;
    else if (best.met) classLine = `Norma izpildīta: ${formatPoints(best.points)} no ${best.played}.`;
    else classLine = `Labākais: ${formatPoints(best.points)} no ${best.played}, pietrūka ${formatPoints(best.shortBy)}.`;
  }
  const rating = dossier.player.rating && dossier.player.rating > 0 ? dossier.player.rating : null;
  const path = rating ? null : fidePath(dossier.tournaments, dossier.today);
  const nextRated = [
    ...dossier.upcoming.filter(fideRapid).map((row) => row.startDate),
    ...dossier.tournaments.filter((t) => fideRapid(t) && (t.startDate || t.endDate) > dossier.today).map((t) => t.startDate || t.endDate),
  ]
    .filter((date) => date && date > dossier.today)
    .sort()[0];
  const fideLine = rating
    ? `FIDE reitings ${rating}.`
    : path && (path.counted.length || path.disregarded.length || nextRated)
      ? `${Math.min(path.counted.length, FIDE_MIN_GAMES)} no ${FIDE_MIN_GAMES} partijām pret reitingotiem${nextRated ? ` · nākamā iespēja ${formatDate(nextRated).slice(0, 5)}.` : "."}`
      : "";
  const rows = [
    step && classLine ? { label: `Ceļš uz ${step.target} klasi`, text: classLine } : null,
    fideLine ? { label: rating ? "FIDE" : "Ceļš uz FIDE reitingu", text: fideLine } : null,
  ].filter((row): row is { label: string; text: string } => row != null);
  if (!rows.length) return null;
  return (
    <div className="card grid divide-y divide-line px-4 py-1">
      {rows.map((row) => (
        <button key={row.label} type="button" onClick={onOpen} className="flex w-full min-w-0 items-center gap-3 py-3 text-left">
          <span className="min-w-0 flex-1">
            <span className="block text-sm text-muted">{row.label}</span>
            <span className="block font-medium">{row.text}</span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
        </button>
      ))}
    </div>
  );
}

/** The rule behind a card's numbers: one tap away instead of under every number. */
function HowCounted({ children }: { children: ReactNode }) {
  return (
    <details className="mt-3">
      <summary className="cursor-pointer py-3 text-sm text-muted">Kā tas rēķināts</summary>
      <p className="mt-1 text-xs text-muted">{children}</p>
    </details>
  );
}

/* ---------- 2. FIDE rating ---------- */

export function FideCard({ dossier }: { dossier: Dossier }) {
  if (dossier.player.rating && dossier.player.rating > 0) {
    return (
      <section className={box}>
        <h3 className="text-xl">FIDE reitings</h3>
        <p className="mt-1 font-display text-4xl text-pine tabular-nums">{dossier.player.rating}</p>
        <FideLog dossier={dossier} rated />
      </section>
    );
  }
  const path = fidePath(dossier.tournaments, dossier.today);
  const rated = dossier.upcoming.filter(fideRapid).length + dossier.tournaments.filter((t) => fideRapid(t) && t.endDate >= dossier.today).length;
  if (!path.counted.length && !path.disregarded.length && !rated) return null;
  const counted = path.counted.length;
  return (
    <section data-reveal className={box}>
      <h3 className="text-xl">Ceļš uz pirmo FIDE reitingu (ātrais šahs)</h3>
      <div className="mt-2 flex items-center gap-1.5" aria-label={`${Math.min(counted, FIDE_MIN_GAMES)} no ${FIDE_MIN_GAMES} partijām`}>
        {Array.from({ length: FIDE_MIN_GAMES }, (_, index) => (
          <span key={index} className={`h-2.5 flex-1 rounded-full ${index < counted ? "bg-pine" : "bg-line"}`} />
        ))}
      </div>
      <p className="mt-2 text-sm">
        {counted >= FIDE_MIN_GAMES
          ? `${counted} ieskaitītas partijas pret reitingotiem pretiniekiem.`
          : `${counted} no ${FIDE_MIN_GAMES} vajadzīgajām partijām pret pretiniekiem ar FIDE reitingu. Vēl ${path.needed}.`}
        {path.estimate != null
          ? ` Ja aprēķinātu tagad: ap ${path.estimate}${path.estimate < FIDE_FLOOR ? ` — zem ${FIDE_FLOOR}, tādu FIDE nepublicē` : ""}.`
          : ""}
      </p>
      {path.disregarded.length ? (
        <p className="mt-1 text-sm text-muted">
          Pirmajā reitinga turnīrā ({path.disregarded[0].tournament.name.replace(/[“”]/g, "").slice(0, 40)}…) pret reitingotiem bija 0 punktu
          no {path.disregarded.length}: pēc FIDE noteikumiem tādu pirmo turnīru neņem vērā.
        </p>
      ) : null}
      <FideLog dossier={dossier} />
      {rated ? <p className="mt-1 text-sm text-muted">Nākamie FIDE ātrā šaha reitinga turnīri: {rated} (sarakstā “Nākamie turnīri” sadaļā Tuvākie).</p> : null}
      <HowCounted>
        FIDE ātrā šaha noteikumi (2024): vismaz 5 partijas pret reitingotiem 26 mēnešu laikā; aprēķinam pieskaita divus 1800 pretiniekus ar
        neizšķirtu; publicē, ja reitings ir vismaz 1400. Aplēse ir orientējoša.
      </HowCounted>
    </section>
  );
}

/** Rated tournaments one by one: the rated games in each, the total so far and the change or estimate after it. */
function FideLog({ dossier, rated = false }: { dossier: Dossier; rated?: boolean }) {
  const steps = fideSteps(dossier.tournaments, dossier.today);
  if (!steps.length) return null;
  return (
    <details className="mt-2">
      <summary className="cursor-pointer py-3 text-sm font-medium">Pa reitinga turnīriem</summary>
      <ol className="grid gap-2 text-sm">
        {[...steps].reverse().map((step) => (
          <li key={step.tournament.id} className="grid gap-0.5">
            <span className="font-medium">{compactTournamentName(step.tournament.name)}</span>
            <span className="text-muted tabular-nums">
              {formatDate(step.tournament.endDate)} · {formatPoints(step.points)} no {step.games} pret reitingotiem
              {rated ? "" : ` · kopā ${step.total}`}
              {step.change != null ? ` · reitings ${step.change > 0 ? "+" : ""}${step.change}` : !rated && step.estimate != null ? ` · aplēse ap ${step.estimate}` : ""}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

/* ---------- 3. Shared place, tiebreaks, “with a win” ---------- */

/** The official place (chess-results "Rk.", after tiebreaks), as "15." — null when not known. */
function placeText(tournament: Tournament): string | null {
  const rank = officialPlace(tournament);
  return rank ? `${rank}.` : null;
}

export function PlaceShare({ tournament }: { tournament: Tournament }) {
  const placing = tournament.placing;
  if (!placing || placing.points == null) return null;
  const shared = placing.tied > 1;
  return (
    <div className="mb-3 text-sm">
      <p>
        {shared
          ? `${placeText(tournament) ?? `${placing.from}.–${placing.to}.`} vieta. Ar tikpat punktiem (${pointsText(placing.points)}) bija ${placing.tied} spēlētāji, ${placing.from}.–${placing.to}. vieta.`
          : `${placing.from}. vieta ar ${pointsText(placing.points)}, neviens cits ar tikpat punktiem.`}
        {placing.ratingChange != null ? ` FIDE reitings ${placing.ratingChange > 0 ? "+" : ""}${placing.ratingChange.toLocaleString("lv")}.` : ""}
      </p>
      {shared && placing.tiebreaks.length ? (
        <p className="text-muted">
          Precīzo vietu noteica papildrādītāji: {placing.tiebreaks.map((tb) => `${tb.label} ${tb.value}`).join(" · ")}.
        </p>
      ) : null}
    </div>
  );
}

export function WinProjection({ tournament, light = false }: { tournament: Tournament; light?: boolean }) {
  const placing = tournament.placing;
  if (!placing?.field || placing.points == null) return null;
  const done = new Set(tournament.games.filter((game) => game.score != null).map((game) => game.round)).size;
  if (tournament.roundsScheduled != null && done >= tournament.roundsScheduled) return null;
  const win = projectedPlace(placing.field, placing.points, 1);
  const draw = projectedPlace(placing.field, placing.points, 0.5);
  const range = (row: { from: number; to: number }) => (row.from === row.to ? `${row.from}.` : `${row.from}.–${row.to}.`);
  return (
    <p className={`text-sm ${light ? "mt-1 text-on-pine" : "mb-2 text-muted"}`}>
      Pēc pašreizējās tabulas: ar uzvaru {range(win)} vieta, ar neizšķirtu {range(draw)} (citi arī spēlē, tāpēc tikai orientieris).
    </p>
  );
}

/* ---------- 4. Timetable ---------- */

export function Timetable({ tournament, now, light = false }: { tournament: Tournament; now: number; light?: boolean }) {
  const rows = tournament.schedule;
  if (!rows.length) return null;
  const doneRounds = new Set(tournament.games.filter((game) => game.score != null).map((game) => game.round));
  const length = gameMinutes(tournament.timeControl);
  const last = rows[rows.length - 1];
  const lastStart = rigaInstant(last.date, last.time);
  const end = lastStart != null && length ? new Date(lastStart + length * 60_000) : null;
  const endText = end
    ? new Intl.DateTimeFormat("lv-LV", { timeZone: "Europe/Riga", hour: "2-digit", minute: "2-digit" }).format(end)
    : "";
  const days = new Set(rows.map((row) => row.date));
  const nextRow = rows.find((row) => !doneRounds.has(row.round) && (rigaInstant(row.date, row.time) ?? 0) > now - 45 * 60_000);
  return (
    <div className={light ? "mt-3" : "mb-3"}>
      <p className={`flex items-center gap-1.5 text-sm font-medium ${light ? "text-white" : ""}`}>
        <Clock className="size-4" aria-hidden />
        Dienas grafiks{endText ? ` · beigas ap ${endText}` : ""}
      </p>
      <ol className="mt-1.5 flex flex-wrap gap-1.5">
        {rows.map((row) => {
          const done = doneRounds.has(row.round);
          const current = nextRow?.round === row.round;
          const cls = light
            ? current
              ? "bg-white text-pine"
              : done
                ? "bg-white/15 text-on-pine line-through decoration-1"
                : "border border-white/40 text-white"
            : current
              ? "bg-pine text-white"
              : done
                ? "bg-bg-deep text-muted line-through decoration-1"
                : "border border-line";
          return (
            <li key={row.round} className={`rounded-lg px-2 py-1 text-xs tabular-nums ${cls}`}>
              <span className="font-medium">{row.round}.</span> {days.size > 1 ? `${formatDate(row.date).slice(0, 5)} ` : ""}
              {row.time}
            </li>
          );
        })}
      </ol>
      {length ? (
        <p className={`mt-1 text-xs ${light ? "text-on-pine" : "text-muted"}`}>
          Viena partija ilgst līdz ~{length} min (abi pulksteņi, ap 40 gājieniem).
        </p>
      ) : null}
    </div>
  );
}

/* ---------- 5. Upcoming tournaments ---------- */

function icsFor(row: Upcoming): string {
  const day = (iso: string) => iso.replace(/-/g, "");
  const next = new Date(`${row.endDate || row.startDate}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const escape = (text: string) => text.replace(/([,;\\])/g, "\\$1").replace(/\n/g, " ");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//saha//LV",
    "BEGIN:VEVENT",
    `UID:${row.id}@saha`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
    `DTSTART;VALUE=DATE:${day(row.startDate)}`,
    `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replace(/-/g, "")}`,
    `SUMMARY:${escape(row.name)}`,
    row.location ? `LOCATION:${escape(row.location)}` : "",
    `URL:${row.url}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .filter(Boolean)
    .join("\r\n");
}

/** An entered tournament in the shape the calendar file needs. */
function enteredAsRow(tournament: Tournament): Upcoming {
  return {
    id: tournament.id,
    name: shortTournamentName(tournament.name),
    startDate: tournament.startDate || tournament.endDate,
    endDate: tournament.endDate,
    url: chessResultsHref(tournament.playerUrl || tournament.url),
    location: tournament.location,
    timeControl: tournament.timeControl,
    rounds: tournament.roundsScheduled,
    fideRated: false,
  };
}

function downloadIcs(row: Upcoming) {
  const blob = new Blob([icsFor(row)], { type: "text/calendar" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `turnirs-${row.id}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function UpcomingList({ dossier }: { dossier: Dossier }) {
  // Entered and open tournaments in one list, nearest first.
  const items = [
    ...dossier.tournaments
      .filter((t) => t.endDate && (t.startDate || t.endDate) > dossier.today)
      .map((tournament) => ({ date: tournament.startDate || tournament.endDate, tournament, row: null })),
    ...dossier.upcoming.map((row) => ({ date: row.startDate, tournament: null, row })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.tournament ? -1 : 1));
  if (!items.length) return null;
  return (
    <section id="nakamie" data-reveal className={`${box} scroll-mt-28`}>
      <h3 className="text-xl">Nākamie turnīri</h3>
      <p className="mt-1 text-sm text-muted">Valtera līmenim, tuvākie augšā.</p>
      <ul className="mt-3 grid grid-cols-1 gap-3">
        {items.map(({ tournament, row }) =>
          tournament ? (
            <li key={tournament.id} className="text-sm">
              <span className="mr-2 rounded-full bg-pine px-2 py-0.5 text-xs font-medium text-white">Pieteikts</span>
              <span className="font-medium">{shortTournamentName(tournament.name)}</span>
              <span className="block text-muted">
                <span className="tabular-nums">
                  {formatDate(tournament.startDate || tournament.endDate)}
                  {tournament.startDate && tournament.endDate !== tournament.startDate ? `–${formatDate(tournament.endDate)}` : ""}
                </span>
                {tournament.roundsScheduled ? ` · ${tournament.roundsScheduled} kārtas` : ""}
              </span>
              <span className="mt-2 flex flex-wrap gap-2">
                <a className="glass-btn inline-flex h-11 items-center gap-1 rounded-full px-4 font-medium text-pine" href={chessResultsHref(tournament.playerUrl || tournament.url)} target="_blank" rel="noreferrer">
                  chess-results <ExternalLink className="size-3.5" aria-hidden />
                </a>
                <button type="button" className="glass-btn inline-flex h-11 items-center gap-1 rounded-full px-4 font-medium text-pine" onClick={() => downloadIcs(enteredAsRow(tournament))}>
                  <CalendarPlus className="size-4" aria-hidden /> Kalendārā
                </button>
              </span>
            </li>
          ) : row ? (
            <li key={row.id} className="text-sm">
              <span className="mr-2 rounded-full bg-bg-deep px-2 py-0.5 text-xs font-medium text-muted">Nav pieteikts</span>
              {row.fideRated ? <span className="mr-2 rounded-full bg-pine-soft px-2 py-0.5 text-xs font-medium text-pine">FIDE reitings</span> : null}
              <span className="font-medium">{shortTournamentName(row.name)}</span>
              <span className="block text-muted">
                <span className="tabular-nums">
                  {formatDate(row.startDate)}
                  {row.endDate && row.endDate !== row.startDate ? `–${formatDate(row.endDate)}` : ""}
                </span>
                {row.rounds ? ` · ${row.rounds} kārtas` : ""}
                {row.location ? ` · ${row.location}` : ""}
              </span>
              <span className="mt-2 flex flex-wrap gap-2">
                <a className="glass-btn inline-flex h-11 items-center gap-1 rounded-full px-4 font-medium text-pine" href={chessResultsHref(row.url)} target="_blank" rel="noreferrer">
                  chess-results <ExternalLink className="size-3.5" aria-hidden />
                </a>
                <button type="button" className="glass-btn inline-flex h-11 items-center gap-1 rounded-full px-4 font-medium text-pine" onClick={() => downloadIcs(row)}>
                  <CalendarPlus className="size-4" aria-hidden /> Kalendārā
                </button>
              </span>
            </li>
          ) : null,
        )}
      </ul>
    </section>
  );
}

/* ---------- 6. Series ---------- */

export function SeriesCard({ dossier }: { dossier: Dossier }) {
  const groups = seriesGroups(dossier.tournaments);
  if (!groups.length) return null;
  return (
    <section data-reveal className={box}>
      <h3 className="text-xl">Turnīru sērijas</h3>
      {groups.map((group) => {
        const total = group.stages.reduce((sum, t) => sum + (t.points ?? 0), 0);
        const rounds = group.stages.reduce((sum, t) => sum + roundsSoFar(t, dossier.today), 0);
        return (
          <div key={group.key} className="mt-3">
            <p className="font-medium">
              {group.title} · {group.stages.length} posmi · {formatPoints(total)} no {rounds}
            </p>
            <div className="mt-1 overflow-x-auto">
              <table className="w-full min-w-[18rem] text-sm tabular-nums">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="py-1 pr-3 font-normal">Posms</th>
                    <th className="py-1 pr-3 font-normal">Datums</th>
                    <th className="py-1 pr-3 font-normal">Klase</th>
                    <th className="py-1 pr-3 font-normal">Punkti</th>
                    <th className="py-1 font-normal">Vieta</th>
                  </tr>
                </thead>
                <tbody>
                  {group.stages.map((stage) => {
                    return (
                      <tr key={stage.id} className="border-t border-line">
                        <td className="py-1 pr-3">{stageOf(stage.name) || "—"}</td>
                        <td className="py-1 pr-3">{formatDate(stage.endDate)}</td>
                        <td className="py-1 pr-3">{sportClass(stage)?.replace(" sporta klase", " sp. kl.") ?? "—"}</td>
                        <td className="py-1 pr-3">
                          {formatPoints(stage.points)}/{stage.roundsScheduled ?? stage.games.length}
                        </td>
                        <td className="py-1">
                          {placeText(stage) ?? (stage.placing && stage.placing.tied > 1 ? `${stage.placing.from}.–${stage.placing.to}.` : "—")}
                          {stage.fieldSize ? <span className="text-muted"> / {stage.fieldSize}</span> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </section>
  );
}

/* ---------- 7. Share card ---------- */

function bestWin(tournament: Tournament): Game | null {
  return (
    tournament.games
      .filter((game) => isPlayed(game) && game.result === "win")
      .sort((a, b) => (b.opponentPoints ?? 0) - (a.opponentPoints ?? 0) || (b.opponentRating ?? 0) - (a.opponentRating ?? 0))[0] ?? null
  );
}

/** One share picture: a title, a date line, the big number (and a place beside it), and up to two notes. */
type ShareSpec = { title: string; when: string; big: string; bigLabel: string; side: string; sideLabel: string; notes: string[]; file: string };

function tournamentShare(tournament: Tournament): ShareSpec {
  const placing = tournament.placing;
  // The official place after tiebreaks, not the points tie (11.–18.): that is what the result list says.
  const place = placeText(tournament) ?? (placing && placing.tied > 1 ? `${placing.from}.–${placing.to}.` : "");
  const win = bestWin(tournament);
  const norm = normFor(tournament);
  const notes: string[] = [];
  if (win) notes.push(`Labākā uzvara: ${personName(win.opponent)}${win.opponentPoints != null ? ` (${formatPoints(win.opponentPoints)} p.)` : ""}`);
  if (norm && norm.played > 0 && norm.remaining === 0 && norm.possible) {
    notes.push(norm.met ? `${norm.target} sporta klases norma izpildīta!` : `${norm.target} klases normai pietrūka ${formatPoints(norm.shortBy)} p.`);
  }
  return {
    title: shortTournamentName(tournament.name),
    when: formatDate(tournament.endDate),
    big: formatPoints(tournament.points),
    bigLabel: `punkti no ${tournament.roundsScheduled ?? tournament.games.length}`,
    side: place,
    sideLabel: `vieta${tournament.fieldSize ? ` no ${tournament.fieldSize}` : ""}`,
    notes,
    file: `turnirs-${tournament.id}.png`,
  };
}

async function shareImage(name: string, spec: ShareSpec): Promise<"shared" | "saved" | "failed"> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "failed";
  await document.fonts?.ready;
  const serif = getComputedStyle(document.documentElement).getPropertyValue("--font-display").trim() || "Georgia, serif";
  const sans = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  ctx.fillStyle = "#1e4a38";
  ctx.fillRect(0, 0, 1080, 1350);
  // The page's chessboard photo under a deep green veil, so the white text stays readable.
  try {
    const board = new Image();
    board.src = "/bg.jpg";
    await board.decode();
    const scale = Math.max(1080 / board.naturalWidth, 1350 / board.naturalHeight);
    const w = board.naturalWidth * scale;
    const h = board.naturalHeight * scale;
    ctx.drawImage(board, (1080 - w) / 2, (1350 - h) / 2, w, h);
    ctx.fillStyle = "rgb(22 56 42 / 0.8)";
    ctx.fillRect(0, 0, 1080, 1350);
  } catch {
    // No photo: the plain green stays.
  }
  // Header: the site's rook tile, the name and the FIDE number beside it.
  try {
    const rook = new Image();
    rook.src = "/icon-512.png";
    await rook.decode();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(80, 80, 144, 144, 32);
    ctx.clip();
    ctx.drawImage(rook, 80, 80, 144, 144);
    ctx.restore();
    ctx.strokeStyle = "rgb(255 255 255 / 0.35)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(81, 81, 142, 142, 31);
    ctx.stroke();
  } catch {
    // No icon: the name still starts at the same place.
  }
  ctx.fillStyle = "#ffffff";
  ctx.font = `600 60px ${serif}`;
  ctx.fillText(name, 260, 150);
  ctx.fillStyle = "#d3e8dd";
  ctx.font = `400 36px ${sans}`;
  ctx.fillText(`FIDE ${PLAYER.fideId}`, 260, 205);
  ctx.fillStyle = "#ffffff";
  ctx.font = `600 64px ${serif}`;
  const title = spec.title;
  const words = title.split(/\s+/);
  let line = "";
  let y = 340;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > 920 && line) {
      ctx.fillText(line, 80, y);
      line = word;
      y += 78;
      if (y > 560) break;
    } else line = test;
  }
  if (y <= 560) ctx.fillText(line, 80, y);
  ctx.fillStyle = "#d3e8dd";
  ctx.font = `400 38px ${sans}`;
  ctx.fillText(spec.when, 80, y + 70);
  ctx.fillStyle = "#ffffff";
  ctx.font = `600 200px ${serif}`;
  ctx.fillText(spec.big, 80, 860);
  ctx.font = `400 48px ${sans}`;
  ctx.fillText(spec.bigLabel, 80, 930);
  if (spec.side) {
    ctx.font = `600 120px ${serif}`;
    ctx.fillText(spec.side, 600, 860);
    ctx.font = `400 48px ${sans}`;
    ctx.fillText(spec.sideLabel, 600, 930);
  }
  ctx.font = `400 40px ${sans}`;
  ctx.fillStyle = "#d3e8dd";
  spec.notes.slice(0, 3).forEach((note, index) => ctx.fillText(note, 80, 1060 + index * 64));
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return "failed";
  const file = new File([blob], spec.file, { type: "image/png" });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: title });
      return "shared";
    }
  } catch (error) {
    if ((error as Error).name === "AbortError") return "shared";
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  return "saved";
}

export function ShareButton({ name, tournament }: { name: string; tournament: Tournament }) {
  if (tournament.points == null) return null;
  return <ShareSpecButton name={name} spec={() => tournamentShare(tournament)} label="Dalīties ar rezultātu" />;
}

function ShareSpecButton({ name, spec, label }: { name: string; spec: () => ShareSpec; label: string }) {
  const [state, setState] = useState("");
  return (
    <button
      type="button"
      className="glass-btn mt-4 mr-3 inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-pine"
      onClick={async () => {
        setState("…");
        const result = await shareImage(name, spec());
        setState(result === "saved" ? "Attēls saglabāts" : result === "failed" ? "Neizdevās" : "");
      }}
    >
      <Share2 className="size-4" aria-hidden />
      {label}
      {state ? <span className="font-normal text-muted">{state}</span> : null}
    </button>
  );
}

/* ---------- 7b. The year in numbers ---------- */

/** December and January: the year (in January the one just ended) in numbers, with a share picture. */
export function YearCard({ name, dossier }: { name: string; dossier: Dossier }) {
  const month = Number(dossier.today.slice(5, 7));
  if (month !== 12 && month !== 1) return null;
  const year = String(Number(dossier.today.slice(0, 4)) - (month === 1 ? 1 : 0));
  const data = yearInNumbers(dossier.tournaments, year, dossier.today);
  if (!data) return null;
  const facts = [
    `${data.tournaments} ${data.tournaments === 1 ? "turnīrs" : "turnīri"}`,
    `${data.played} ${data.played % 10 === 1 && data.played % 100 !== 11 ? "partija" : "partijas"}`,
    `${data.wins} ${data.wins % 10 === 1 && data.wins % 100 !== 11 ? "uzvara" : "uzvaras"}, ${data.draws} neizšķ., ${data.losses} zaud.`,
  ];
  const notes = [
    data.bestPlace ? `Labākā vieta: ${data.bestPlace}.` : "",
    data.rival ? `Biežākais pretinieks: ${personName(data.rival.name)} (${formatPoints(data.rival.points)} no ${data.rival.games})` : "",
    data.ratedGames ? `${data.ratedGames} ātrā šaha partijas pret FIDE reitingotiem` : "",
  ].filter(Boolean);
  return (
    <section className={box}>
      <h3 className="text-xl">{data.year}. gads skaitļos</h3>
      <p className="mt-1 font-display text-5xl leading-none text-pine tabular-nums">{data.percent}%</p>
      <p className="mt-1 text-sm text-muted">no iespējamajiem punktiem</p>
      <p className="mt-3 text-sm">{facts.join(" · ")}</p>
      {notes.length ? (
        <ul className="mt-2 grid gap-1 text-sm text-muted">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ) : null}
      <ShareSpecButton
        name={name}
        label="Dalīties ar gadu"
        spec={() => ({
          title: `${data.year}. gads šahā`,
          when: facts.join(" · "),
          big: `${data.percent}%`,
          bigLabel: "no iespējamajiem punktiem",
          side: data.bestPlace ? `${data.bestPlace}.` : "",
          sideLabel: "labākā vieta",
          notes,
          file: `gads-${data.year}.png`,
        })}
      />
    </section>
  );
}

/* ---------- 8. The opponent's day ---------- */

export function OppDay({ next, dossier, meetings }: { next: NextGame; dossier: Dossier; meetings: Game[] }) {
  if (isBye(next.opponent)) return null;
  const day = next.oppDay;
  const games = day?.games ?? [];
  // The same marks as Valters's own rounds: 1, ½, 0.
  const mark = (result: GameResult) => (result === "win" ? "1" : result === "loss" ? "0" : result === "draw" ? "½" : "–");
  // Valters's own games by opponent name: who they have both played.
  const mine = new Map<string, Game[]>();
  for (const tournament of dossier.tournaments) {
    for (const game of tournament.games) {
      if (!isPlayed(game)) continue;
      const key = foldName(game.opponent);
      mine.set(key, [...(mine.get(key) ?? []), game]);
    }
  }
  const ours = (name: string) => mine.get(foldName(name)) ?? [];
  const common = games
    .filter((game) => !isBye(game.opponent) && ours(game.opponent).length)
    .map((game) => {
      const rows = ours(game.opponent);
      const score = rows.reduce((sum, row) => sum + (row.score ?? 0), 0);
      return `${personName(game.opponent)}: pretiniekam ${resultWord(game.result)}, Valteram ${formatPoints(score)}/${rows.length}`;
    });
  const earlier = [...meetings].sort((a, b) => (a.tournamentDate < b.tournamentDate ? 1 : a.tournamentDate > b.tournamentDate ? -1 : b.round - a.round));
  if (!games.length && earlier.length < 2) return null;
  return (
    <div className="mt-2 text-sm text-on-pine">
      {games.length ? (
        <p>
          Pretinieks šajā turnīrā:{" "}
          <span className="font-medium tabular-nums text-white">{games.map((game) => mark(game.result)).join(" ")}</span>
        </p>
      ) : null}
      {common.length ? <p className="mt-0.5">Kopīgi pretinieki: {common.slice(0, 3).join(" · ")}.</p> : null}
      <details className="mt-1">
        <summary className="cursor-pointer py-3 font-medium text-white">Vairāk par pretinieku</summary>
        {games.length ? (
          <>
            <p className="mt-1 text-white">Viņa partijas šajā turnīrā</p>
            <ul className="mt-1 grid gap-1">
              {games.map((game) => (
                <li key={game.round} className="tabular-nums">
                  {game.round}. kārta · {colorWord(game.color)} · pret {isBye(game.opponent) ? "brīvs" : personName(game.opponent)}: {resultWord(game.result)}
                  {!isBye(game.opponent) && ours(game.opponent).length ? " · arī Valtera pretinieks" : ""}
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {earlier.length ? (
          <>
            <p className="mt-3 text-white">Valtera partijas pret viņu</p>
            <ul className="mt-1 grid gap-1">
              {earlier.map((game) => (
                <li key={`${game.tournamentId}-${game.round}`} className="tabular-nums">
                  {formatDate(game.tournamentDate)} · {colorWord(game.color)}: {resultWord(game.result)} · {compactTournamentName(game.tournamentName)}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </details>
    </div>
  );
}

/* ---------- 9. Goal for the tournament ---------- */

const GOAL_KEY = "valters-goal-";

export function GoalLine({ tournament, light = false }: { tournament: Tournament; light?: boolean }) {
  const [goal, setGoal] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    const raw = safeStorage.get(GOAL_KEY + tournament.id);
    setGoal(raw != null && raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : null);
  }, [tournament.id]);
  const rounds = tournament.roundsScheduled;
  if (!rounds) return null;
  const points = tournament.points ?? 0;
  const done = new Set(tournament.games.filter((game) => game.score != null).map((game) => game.round)).size;
  const left = Math.max(0, rounds - done);
  const choose = (value: number | null) => {
    setGoal(value);
    setEditing(false);
    if (value == null) safeStorage.remove(GOAL_KEY + tournament.id);
    else safeStorage.set(GOAL_KEY + tournament.id, String(value));
  };
  // Only goals still reachable: above the current points, at most everything left won.
  const options = Array.from({ length: rounds * 2 }, (_, index) => (index + 1) / 2).filter((value) => value > points && value <= points + left);
  const tone = light ? "text-on-pine" : "text-muted";
  return (
    <div className={`text-sm ${light ? "mt-2" : "mb-3"}`}>
      {goal != null && !editing ? (
        <p className={tone}>
          <Target className="mr-1 inline size-4 align-[-3px]" aria-hidden />
          Mērķis: {pointsText(goal)}.{" "}
          {points >= goal
            ? "Sasniegts!"
            : goal - points > left
              ? "Šoreiz vairs nevar sasniegt."
              : `Vajag vēl ${formatPoints(goal - points)} no ${left} ${roundWord(left)}.`}{" "}
          <button type="button" className="inline-flex min-h-11 items-center underline underline-offset-4" onClick={() => setEditing(true)}>
            Mainīt
          </button>
        </p>
      ) : editing || goal == null ? (
        <div>
          <p className={tone}>
            <Target className="mr-1 inline size-4 align-[-3px]" aria-hidden />
            {goal == null && !editing ? (
              <button type="button" className="inline-flex min-h-11 items-center underline underline-offset-4" onClick={() => setEditing(true)}>
                Uzlikt mērķi šim turnīram
              </button>
            ) : (
              "Cik punktu mērķis? (saglabājas tikai šajā ierīcē)"
            )}
          </p>
          {editing ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {options.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => choose(value)}
                  className={`h-11 min-w-11 rounded-full px-3 text-sm tabular-nums ${goal === value ? (light ? "glass-sheen bg-white text-pine" : "glass-btn-on") : light ? "glass-btn-light text-white" : "glass-btn"}`}
                >
                  {formatPoints(value)}
                </button>
              ))}
              {goal != null ? (
                <button type="button" onClick={() => choose(null)} className={`h-11 rounded-full px-4 text-sm ${light ? "glass-btn-light text-white" : "glass-btn"}`}>
                  Noņemt
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
