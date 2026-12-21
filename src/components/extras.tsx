import { useEffect, useState, type ReactNode } from "react";
import { CalendarPlus, CheckCircle2, ChevronRight, Clock, ExternalLink, Share2, Target } from "lucide-react";
import { colorWord, plural, compactTournamentName, formatDate, formatPoints, pointsText, resultWord, shortTournamentName, isBye, isPlayed, personName, rigaInstant, foldName } from "@/lib/chess/parse";
import { safeStorage } from "@/lib/storage";
import { enteredRow, icsFile, type CalendarRow } from "@/lib/calendar";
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
import type { Dossier, Game, GameResult, NextGame, Tournament } from "@/lib/chess/types";

const box = "min-w-0 card p-4 sm:px-5";

function roundWord(count: number): string {
  return plural(count, "kārtas", "kārtām");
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
    <div className="card grid divide-y divide-line px-4 py-1 sm:px-5">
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
          <span key={index} className={`h-2.5 flex-1 rounded-full ${index < counted ? "bg-chart" : "bg-line"}`} />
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
          Pirmajā reitinga turnīrā ({compactTournamentName(path.disregarded[0].tournament.name)}) pret reitingotiem bija 0 punktu
          no {path.disregarded.length}: pēc FIDE noteikumiem tādu pirmo turnīru neņem vērā.
        </p>
      ) : null}
      <FideLog dossier={dossier} />
      {rated ? <p className="mt-1 text-sm text-muted">Nākamie FIDE ātrā šaha reitinga turnīri: {rated} (sadaļā Tuvākie).</p> : null}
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
          ? `${placeText(tournament) ?? `${placing.from}.–${placing.to}.`} vieta. Ar tikpat punktiem (${pointsText(placing.points)}) bija ${placing.tied} ${plural(placing.tied, "spēlētājs", "spēlētāji")}, ${placing.from}.–${placing.to}. vieta.`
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

function downloadIcs(row: CalendarRow) {
  const blob = new Blob([icsFile([row])], { type: "text/calendar" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `turnirs-${row.id}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** `title` only where the list is one part of a page about something else. */
export function UpcomingList({ dossier, title }: { dossier: Dossier; title?: string }) {
  // Entered and open tournaments in one list, nearest first.
  const items = [
    ...dossier.tournaments
      .filter((t) => t.endDate && (t.startDate || t.endDate) > dossier.today)
      .map((tournament) => ({ date: tournament.startDate || tournament.endDate, tournament, row: null })),
    ...dossier.upcoming.map((row) => ({ date: row.startDate, tournament: null, row })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.tournament ? -1 : 1));
  if (!items.length && title) return null;
  return (
    <section id="nakamie" data-reveal className={`${box} scroll-mt-28`}>
      {title ? <h3 className="text-xl">{title}</h3> : null}
      <p className={"text-sm text-muted" + (title ? " mt-1" : "")}>
        {items.length ? "Valtera līmenim, tuvākie augšā." : "Valtera līmeņa turnīri chess-results vēl nav publicēti. Te tie parādīsies paši."}
      </p>
      {items.length ? (
        <ul className="mt-2 grid grid-cols-1 divide-y divide-line">
          {items.map(({ tournament, row }) => {
            const item = tournament ? enteredRow(tournament) : row!;
            const rounds = tournament ? tournament.roundsScheduled : row!.rounds;
            return (
              <li key={item.id} className="py-4 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  {tournament ? (
                    <span className="rounded-full bg-pine px-2 py-0.5 text-xs font-medium text-white">Pieteikts</span>
                  ) : (
                    <span className="rounded-full bg-bg-deep px-2 py-0.5 text-xs font-medium text-muted">Nav pieteikts</span>
                  )}
                  {(tournament ?? row!).fideRated ? <span className="rounded-full bg-pine-soft px-2 py-0.5 text-xs font-medium text-pine">FIDE reitings</span> : null}
                </p>
                <p className="mt-1.5 text-base leading-snug font-medium">{shortTournamentName(item.name)}</p>
                <p className="mt-1 text-muted">
                  <span className="tabular-nums">
                    {formatDate(item.startDate)}
                    {item.endDate && item.endDate !== item.startDate ? `–${formatDate(item.endDate)}` : ""}
                  </span>
                  {rounds ? ` · ${rounds} ${plural(rounds, "kārta", "kārtas")}` : ""}
                  {item.location ? ` · ${item.location}` : ""}
                </p>
                {tournament ? <div className="mt-1"><NormLine tournament={tournament} /></div> : null}
                <p className="mt-3 flex flex-wrap gap-2">
                  <a className="glass-btn inline-flex h-11 items-center gap-2 rounded-full px-4 font-medium text-pine" href={chessResultsHref(item.url)} target="_blank" rel="noreferrer">
                    chess-results <ExternalLink className="size-4" aria-hidden />
                  </a>
                  <button type="button" className="glass-btn inline-flex h-11 items-center gap-2 rounded-full px-4 font-medium text-pine" onClick={() => downloadIcs(item)}>
                    <CalendarPlus className="size-4" aria-hidden /> Kalendārā
                  </button>
                </p>
              </li>
            );
          })}
        </ul>
      ) : null}
      {/* Under the list: the tournaments are what the page is opened for. */}
      <div className={"text-sm " + (items.length ? "border-t border-line pt-4" : "mt-4")}>
        <a href="webcal://saha.kalns.eu/calendar.ics" className="glass-btn inline-flex h-11 items-center gap-2 rounded-full px-4 font-medium text-pine">
          <CalendarPlus className="size-4" aria-hidden />
          Abonēt Valtera turnīrus kalendārā
        </a>
        <p className="mt-2 text-xs text-muted">Telefona kalendārs pats pievieno turnīrus, kuros Valters pieteikts. Google kalendārā: Iestatījumi → Pievienot kalendāru → No URL → saha.kalns.eu/calendar.ics</p>
      </div>
    </section>
  );
}

/* ---------- 6. Series ---------- */

/** Organisers write "I posms" and "3. posms" in one series; the table shows one way. */
function stageNumber(name: string): string {
  const stage = stageOf(name).toUpperCase();
  const roman = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"].indexOf(stage) + 1;
  return roman ? `${roman}.` : stage ? `${stage}.` : "—";
}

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
                        <td className="py-1 pr-3">{stageNumber(stage.name)}</td>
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
    bigLabel: `${pointsText(tournament.points).split(" ")[1] ?? "punkti"} no ${tournament.roundsScheduled ?? tournament.games.length}`,
    side: place,
    sideLabel: `vieta${tournament.fieldSize ? ` no ${tournament.fieldSize}` : ""}${tournament.provisional ? " · pagaidu" : ""}`,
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
  // One line that must end inside the picture: a long one gets smaller letters.
  const fitLine = (text: string, x: number, y: number, size: number, max: number) => {
    let px = size;
    do ctx.font = `400 ${px}px ${sans}`;
    while (ctx.measureText(text).width > max && --px > 20);
    ctx.fillText(text, x, y);
  };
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
  fitLine(spec.when, 80, y + 70, 38, 920);
  ctx.fillStyle = "#ffffff";
  ctx.font = `600 200px ${serif}`;
  ctx.fillText(spec.big, 80, 860);
  fitLine(spec.bigLabel, 80, 930, 48, spec.side ? 480 : 920);
  if (spec.side) {
    ctx.font = `600 120px ${serif}`;
    ctx.fillText(spec.side, 600, 860);
    fitLine(spec.sideLabel, 600, 930, 48, 400);
  }
  ctx.fillStyle = "#d3e8dd";
  spec.notes.slice(0, 3).forEach((note, index) => fitLine(note, 80, 1060 + index * 64, 40, 920));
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
      className="glass-btn inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-pine"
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
  const before = yearInNumbers(dossier.tournaments, String(Number(year) - 1), dossier.today);
  const compare = before ? `${before.year}. gadā ${before.percent}%` : "";
  const facts = [
    `${data.tournaments} ${plural(data.tournaments, "turnīrs", "turnīri")}`,
    `${data.played} ${plural(data.played, "partija", "partijas")}`,
    `${data.wins} ${plural(data.wins, "uzvara", "uzvaras")}, ${data.draws} neizšķ., ${data.losses} zaud.`,
  ];
  const notes = [
    data.bestPlace ? `Labākā vieta: ${data.bestPlace}.` : "",
    data.rival ? `Biežākais pretinieks: ${personName(data.rival.name)} (${formatPoints(data.rival.points)} no ${data.rival.games})` : "",
    data.ratedGames ? `${data.ratedGames} ātrā šaha ${plural(data.ratedGames, "partija", "partijas")} pret FIDE reitingotiem` : "",
  ].filter(Boolean);
  return (
    <section className={box}>
      <h3 className="text-xl">{data.year}. gads skaitļos</h3>
      <div className="mt-2 mb-4 grid grid-cols-1 gap-x-10 gap-y-3 sm:grid-cols-[auto_minmax(0,1fr)]">
        <div>
          <p className="font-display text-5xl leading-none text-pine tabular-nums">{data.percent}%</p>
          <p className="mt-1 text-sm text-muted">no iespējamajiem punktiem{compare ? ` · ${compare}` : ""}</p>
        </div>
        <ul className="grid content-start gap-1 text-sm text-muted">
          <li className="text-ink">{facts.join(" · ")}</li>
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </div>
      <ShareSpecButton
        name={name}
        label="Dalīties ar gadu"
        spec={() => ({
          title: `${data.year}. gads šahā`,
          when: facts.join(" · "),
          big: `${data.percent}%`,
          bigLabel: compare ? `punktu · ${compare}` : "no iespējamajiem punktiem",
          side: data.bestPlace ? `${data.bestPlace}.` : "",
          sideLabel: "labākā vieta",
          // The best place already stands large beside the percentage.
          notes: notes.filter((note) => !note.startsWith("Labākā vieta")),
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
            <p className="mt-1 text-white">Pretinieka partijas šajā turnīrā</p>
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
            <p className="mt-3 text-white">Valtera un pretinieka partijas</p>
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
