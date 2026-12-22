import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { compactTournamentName, plural, formatDate, formatDates, formatPoints, isPlayed, shortTournamentName } from "@/lib/chess/parse";
import { bestPlace, currentClass, isRunning, nextClassStep, normFor, placeText, roundsSoFar } from "@/lib/chess/progress";
import { sportClass } from "@/lib/chess/insights";
import { scoreRate } from "@/lib/chess/stats";
import type { Dossier, Tournament } from "@/lib/chess/types";

/* Aktuālais side panels: the calendar (next tournament, clock, month) and the season numbers. */

const MONTHS = ["janvāris", "februāris", "marts", "aprīlis", "maijs", "jūnijs", "jūlijs", "augusts", "septembris", "oktobris", "novembris", "decembris"];
const WEEKDAYS = ["P", "O", "T", "C", "Pk", "S", "Sv"];
const WEEKDAY_NAMES = ["Svētdiena", "Pirmdiena", "Otrdiena", "Trešdiena", "Ceturtdiena", "Piektdiena", "Sestdiena"];


function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

function inDays(days: number): string {
  if (days <= 0) return "šodien";
  if (days === 1) return "rīt";
  return `pēc ${days} ${plural(days, "dienas", "dienām")}`;
}

/** Every day from start to end (inclusive), as ISO dates. */
function spanDays(start: string, end: string): string[] {
  const out: string[] = [];
  if (!start) return out;
  const last = end && end >= start ? end : start;
  for (let t = Date.parse(`${start}T12:00:00Z`); t <= Date.parse(`${last}T12:00:00Z`) && out.length < 40; t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

const tidy = shortTournamentName;

/** Tournaments Valters is entered in that have not started yet, nearest first. */
function enteredAhead(dossier: Dossier): Tournament[] {
  return dossier.tournaments
    .filter((t) => t.endDate && (t.startDate || t.endDate) > dossier.today)
    .sort((a, b) => ((a.startDate || a.endDate) < (b.startDate || b.endDate) ? -1 : 1));
}

const MONTHS_SHORT = ["janv.", "febr.", "marts", "apr.", "maijs", "jūn.", "jūl.", "aug.", "sept.", "okt.", "nov.", "dec."];

/**
 * The next tournament he is entered in: a calendar-page tile with its date, how far away it is,
 * the weekday and, once chess-results publishes the timetable, when round 1 starts.
 */
export function NextCard({ dossier }: { dossier: Dossier }) {
  const next = enteredAhead(dossier)[0];
  const date = next ? next.startDate || next.endDate : "";
  const day = date ? new Date(`${date}T12:00:00Z`) : null;
  const first = next?.schedule.find((row) => row.round === 1 && row.time);
  // The goal in this tournament's own points, when it can give the next class: the page's key number.
  const step = nextClassStep(currentClass(dossier.tournaments).label);
  const norm = next ? normFor(next) : null;
  const goal = step && norm && norm.target === step.target && norm.remaining > 0 && norm.possible ? norm : null;
  return (
    <div className={"card grid items-center gap-4 p-4 sm:p-5 " + (day ? "grid-cols-[auto_minmax(0,1fr)]" : "grid-cols-1")}>
      {day ? (
      <div className="grid w-20 overflow-hidden rounded-2xl text-center shadow-[0_8px_20px_-14px_rgb(30_74_56/0.6)] sm:w-24" aria-hidden>
        <span className="bg-pine py-1 text-xs font-medium tracking-wide text-white uppercase">{MONTHS_SHORT[day.getUTCMonth()]}</span>
        <span className="bg-surface py-2 font-display text-4xl leading-none tabular-nums ring-1 ring-line ring-inset sm:text-5xl">{day.getUTCDate()}</span>
      </div>
      ) : null}
      <div className="min-w-0">
        <p className="text-sm text-muted">Nākamais turnīrs</p>
        {next && day ? (
          <>
            <p className="font-display text-3xl leading-tight tabular-nums sm:text-4xl">{inDays(daysBetween(dossier.today, date))}</p>
            <p className="mt-1 text-sm text-muted">
              <span className="whitespace-nowrap">
                {WEEKDAY_NAMES[day.getUTCDay()]}, {day.getUTCDate()}. {MONTHS[day.getUTCMonth()]}
              </span>
              {/* The separators stay outside the unbroken parts: that is where the line may wrap. */}
              {first ? <>{" · "}<span className="whitespace-nowrap">1. kārta {first.time}</span></> : null}
              {next.roundsScheduled ? <>{" · "}<span className="whitespace-nowrap">{next.roundsScheduled} kārtas</span></> : null}
            </p>
            <p className="mt-0.5 line-clamp-2 text-sm leading-snug">{compactTournamentName(next.name)}</p>
          </>
        ) : (
          <p className="mt-1 text-lg">Nav pieteikts</p>
        )}
      </div>
      {goal && step ? (
        <p className="col-span-full flex flex-wrap items-baseline gap-x-2 border-t border-line pt-3">
          <span className="text-sm text-muted">{step.target} klasei vajag</span>
          <span className="font-display text-3xl leading-none tabular-nums sm:text-4xl">
            {formatPoints(goal.needed)} no {goal.remaining}
          </span>
          <span className="text-sm text-muted">vai 1. vietu</span>
        </p>
      ) : null}
    </div>
  );
}

/** "III kl." for a tournament's class, "iesāc." for beginners; nothing when the name does not say. */
function classTag(tournament: { id: string; name: string }): string | null {
  const label = sportClass(tournament);
  if (!label) return null;
  if (label === "Iesācēji") return "iesāc.";
  const digit = Number(label[0]);
  return digit >= 1 && digit <= 4 ? `${["I", "II", "III", "IV"][digit - 1]} kl.` : null;
}

/** One month, Monday first: today, tournaments he is entered in, and other open tournaments. */
function MonthCalendar({ dossier }: { dossier: Dossier }) {
  const [year0, month0] = dossier.today.split("-").map(Number);
  const [shift, setShift] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  // On a phone the month list comes first and the grid is one tap away.
  const [gridOpen, setGridOpen] = useState(false);
  const first = new Date(Date.UTC(year0, month0 - 1 + shift, 1));
  const year = first.getUTCFullYear();
  const month = first.getUTCMonth();
  const marks = useMemo(() => {
    const map = new Map<string, { kind: "entered" | "open"; names: string[] }>();
    for (const t of enteredAhead(dossier).concat(dossier.tournaments.filter((t) => (t.startDate || t.endDate) <= dossier.today))) {
      for (const day of spanDays(t.startDate || t.endDate, t.endDate)) {
        const item = map.get(day) ?? { kind: "entered" as const, names: [] };
        item.kind = "entered";
        item.names.push(tidy(t.name));
        map.set(day, item);
      }
    }
    for (const row of dossier.upcoming) {
      for (const day of spanDays(row.startDate, row.endDate)) {
        const item = map.get(day) ?? { kind: "open" as const, names: [] };
        item.names.push(tidy(row.name));
        map.set(day, item);
      }
    }
    return map;
  }, [dossier]);
  const lead = (first.getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells = Array.from({ length: Math.ceil((lead + length) / 7) * 7 }, (_, i) => {
    const d = new Date(Date.UTC(year, month, i - lead + 1));
    return { iso: d.toISOString().slice(0, 10), day: d.getUTCDate(), out: d.getUTCMonth() !== month };
  });
  const title = `${MONTHS[month][0].toUpperCase()}${MONTHS[month].slice(1)} ${year}`;
  // The shown month as a list: every tournament that starts in it, his own marked.
  const prefix = `${year}-${String(month + 1).padStart(2, "0")}`;
  const monthList = [
    ...dossier.tournaments.map((t) => ({ id: t.id, date: t.startDate || t.endDate, name: t.name, entered: true, tag: classTag(t) })),
    ...dossier.upcoming.map((row) => ({ id: row.id, date: row.startDate, name: row.name, entered: false, tag: classTag(row) })),
  ]
    .filter((item) => item.date.startsWith(prefix))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.entered ? -1 : 1));
  const gridShown = gridOpen || monthList.length === 0;
  return (
    <div className="flex flex-col">
      <div className={"order-3 lg:order-1 " + (gridShown ? "" : "hidden lg:block")}>
      <div className="mt-1 mb-2 flex items-center justify-between px-1">
        <p className="text-muted" aria-live="polite">
          {title}
        </p>
        <div className="flex items-center gap-1">
          {shift !== 0 ? (
            <button type="button" onClick={() => { setShift(0); setPicked(null); }} className="glass-btn mr-1 h-11 rounded-full px-4 text-sm font-medium text-pine">
              Šodien
            </button>
          ) : null}
          <button type="button" onClick={() => { setShift((v) => v - 1); setPicked(null); }} aria-label="Iepriekšējais mēnesis" className="glass-btn inline-flex size-11 items-center justify-center rounded-full">
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <button type="button" onClick={() => { setShift((v) => v + 1); setPicked(null); }} aria-label="Nākamais mēnesis" className="glass-btn inline-flex size-11 items-center justify-center rounded-full">
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>
      </div>
      <div className="card px-3 py-4 sm:px-4">
        <table className="w-full table-fixed border-collapse text-center tabular-nums">
          <caption className="sr-only">{title}: šodiena un turnīru dienas</caption>
          <thead>
            <tr>
              {WEEKDAYS.map((name) => (
                <th key={name} scope="col" className="pb-2 text-xs font-normal text-muted">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: cells.length / 7 }, (_, row) => (
              <tr key={row}>
                {cells.slice(row * 7, row * 7 + 7).map((cell) => {
                  const mark = marks.get(cell.iso);
                  const today = cell.iso === dossier.today;
                  const look = [
                    mark?.kind === "entered" ? "cal-entered font-semibold" : "",
                    today ? "cal-today font-semibold" : "",
                    !today && mark?.kind !== "entered" && cell.out ? "text-muted" : "",
                  ].join(" ");
                  const label = [today ? "šodien" : "", ...(mark?.names ?? [])].filter(Boolean).join(" · ");
                  const chosen = picked === cell.iso;
                  return (
                    <td key={cell.iso} className="py-0.5">
                      <button
                        type="button"
                        onClick={() => setPicked(chosen ? null : cell.iso)}
                        aria-pressed={chosen}
                        title={label || undefined}
                        className={"relative mx-auto grid size-10 place-items-center rounded-[12px] text-[15px] " + look + (chosen ? " ring-2 ring-pine ring-offset-1 ring-offset-surface" : "")}
                      >
                        {cell.day}
                        {mark && mark.kind === "open" ? <span aria-hidden className="absolute bottom-1 size-1.5 rounded-full bg-muted" /> : null}
                        {label ? <span className="sr-only">, {label}</span> : null}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {picked ? (
        <p className="mt-2 px-1 text-sm" aria-live="polite">
          <span className="font-medium">{formatDate(picked)}</span>
          <span className="text-muted">
            {" · "}
            {marks.get(picked)?.names.join(" · ") || (picked === dossier.today ? "šodien turnīra nav" : "turnīra nav")}
          </span>
        </p>
      ) : null}
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="cal-today size-3 rounded-[4px]" aria-hidden /> šodien
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="cal-entered size-3 rounded-[4px]" aria-hidden /> Valtera turnīrs
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-muted" aria-hidden /> cits atvērts turnīrs
        </span>
      </p>
      </div>
      {monthList.length ? (
        <button
          type="button"
          onClick={() => setGridOpen((open) => !open)}
          aria-expanded={gridOpen}
          className="glass-btn order-2 mt-2 h-11 self-start rounded-full px-4 text-sm font-medium text-pine lg:hidden"
        >
          {gridOpen ? "Paslēpt mēneša kalendāru" : "Rādīt mēneša kalendāru"}
        </button>
      ) : null}
      {monthList.length ? (
        <section aria-labelledby="month-list" className="card order-1 px-4 py-3 lg:order-2 lg:mt-4">
          <h3 id="month-list" className="text-base">
            {shift === 0 ? "Šajā mēnesī" : title}
          </h3>
          <ul className="mt-1 grid">
            {monthList.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  // The picked day shows under the calendar, which a phone keeps folded: open it.
                  onClick={() => { setPicked(item.date); setGridOpen(true); }}
                  className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-lg py-1.5 text-left text-sm"
                >
                  <span className="w-7 shrink-0 text-right font-semibold tabular-nums">{Number(item.date.slice(8, 10))}.</span>
                  <span className={"min-w-0 flex-1 line-clamp-2 " + (item.entered ? "font-medium" : "text-muted")}>{compactTournamentName(item.name)}</span>
                  {/* Right column: who plays and the class, so a long name never pushes the tag out of sight. */}
                  <span className="grid shrink-0 justify-items-end gap-1">
                    {item.entered ? <span className="rounded-full bg-pine px-2 py-0.5 text-xs font-medium text-white">Valters</span> : null}
                    {item.tag ? <span className="whitespace-nowrap rounded-full border border-line px-1.5 py-px text-xs text-muted">{item.tag}</span> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function CalendarPanel({ dossier }: { dossier: Dossier }) {
  return (
    <div className="grid">
      <MonthCalendar dossier={dossier} />
    </div>
  );
}

/**
 * The season: the score over every tournament with results, and the tournaments one after another
 * as bars (points as a share of the rounds), so the progress through the season is visible.
 */
export function SeasonNumbers({ dossier }: { dossier: Dossier }) {
  const [active, setActive] = useState<string | null>(null);
  const tournaments = dossier.tournaments
    .filter((t) => t.games.some((g) => g.score != null) && t.points != null)
    .sort((a, b) => ((a.startDate || a.endDate) < (b.startDate || b.endDate) ? -1 : 1));
  const games = tournaments.flatMap((t) => t.games);
  const played = games.filter(isPlayed);
  const rate = scoreRate(games);
  const wins = played.filter((g) => (g.score ?? 0) >= 1).length;
  const draws = played.filter((g) => g.score === 0.5).length;
  const best = bestPlace(tournaments, dossier.today);
  if (!played.length) return <p className="text-sm text-muted">Partiju ar rezultātu vēl nav.</p>;
  // A tournament still going on counts only the rounds with a result, not the ones still to come.
  const bars = tournaments.map((t) => {
    const ongoing = isRunning(t, dossier.today);
    const rounds = roundsSoFar(t, dossier.today);
    const share = rounds > 0 ? Math.round(((t.points ?? 0) / rounds) * 100) : 0;
    // Dark means the class norm was met, by its own rule (60% for IV, 75% above, or 1st place).
    const met = Boolean(normFor(t)?.met);
    return { t, rounds, share, ongoing, met };
  });
  const picked = bars.find((bar) => bar.t.id === active) ?? bars.at(-1);
  return (
    // minmax(0, 1fr) and min-w-0: nine date labels under the bars must not widen the panel.
    <div className="grid grid-cols-1 gap-3 [&>*]:min-w-0">
      <div className="card px-5 py-4">
        <p className="text-sm text-muted">Punkti no iespējamajiem</p>
        <p className="mt-1 font-display text-5xl leading-none tabular-nums">{rate == null ? "—" : `${rate}%`}</p>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-bg-deep/60 px-2 py-2">
            <dt className="text-xs text-muted">Partijas</dt>
            <dd className="text-lg font-semibold tabular-nums">{played.length}</dd>
          </div>
          <div className="rounded-xl bg-bg-deep/60 px-2 py-2">
            <dt className="text-xs text-muted">Uzvaras</dt>
            <dd className="text-lg font-semibold tabular-nums">{wins}</dd>
          </div>
          <div className="rounded-xl bg-bg-deep/60 px-2 py-2">
            <dt className="text-xs whitespace-nowrap text-muted">Labākā vieta</dt>
            <dd className="text-lg font-semibold tabular-nums">{best != null ? `${best}.` : "—"}</dd>
          </div>
        </dl>
        <p className="mt-2 text-xs text-muted">
          {draws} {plural(draws, "neizšķirts", "neizšķirti")}, {played.length - wins - draws}{" "}
          {plural(played.length - wins - draws, "zaudējums", "zaudējumi")} ·{" "}
          {tournaments.length} {plural(tournaments.length, "turnīrs", "turnīri")}, tikai nospēlētās partijas.
        </p>
      </div>
      <section className="card px-5 py-4" aria-labelledby="season-bars">
        <h3 id="season-bars" className="text-base">
          Turnīrs pēc turnīra
        </h3>
        <p className="mt-0.5 text-sm text-muted">Punkti no kārtu skaita katrā turnīrā, vecākais kreisajā pusē. Izvēlies stabiņu.</p>
        {/* Swatches, not "dark/light": in the dark theme the met bars are the light ones. */}
        <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="bg-chart size-2.5 rounded-[3px]" aria-hidden /> norma izpildīta
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="bg-chart-soft size-2.5 rounded-[3px]" aria-hidden /> nav
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 border-t border-dashed border-muted" aria-hidden /> 75%
          </span>
        </p>
        <div className="relative mt-4 h-32">
          <div aria-hidden className="absolute inset-x-0 top-1/4 border-t border-dashed border-line" />
          <span aria-hidden className="absolute right-0 bg-surface pl-1 text-[11px] text-muted" style={{ top: "calc(25% - 0.6rem)" }}>
            75%
          </span>
          <div className="relative flex h-full items-end gap-1.5">
            {bars.map((bar) => {
              const on = picked?.t.id === bar.t.id;
              return (
                <button
                  key={bar.t.id}
                  type="button"
                  aria-pressed={on}
                  aria-label={`${tidy(bar.t.name)}: ${formatPoints(bar.t.points ?? 0)} no ${bar.rounds} (${bar.share}%)${bar.met ? ", norma izpildīta" : ""}`}
                  onClick={() => setActive(bar.t.id)}
                  onFocus={() => setActive(bar.t.id)}
                  onMouseEnter={() => setActive(bar.t.id)}
                  className="group relative flex h-full min-w-0 flex-1 items-end"
                >
                  <span
                    className={
                      "block w-full rounded-t-[6px] rounded-b-[2px] transition-shadow " +
                      (bar.met ? "bg-chart " : "bg-chart-soft ") +
                      (on ? "ring-2 ring-muted/50 ring-offset-2 ring-offset-surface" : "group-hover:ring-1 group-hover:ring-line")
                    }
                    style={{ height: `${Math.max(4, bar.share)}%` }}
                  />
                </button>
              );
            })}
          </div>
        </div>
        {/* First and last date only: under nine narrow bars every date was cut to "11…". The picked
            bar's date is in the line below. */}
        <div aria-hidden className="mt-1 flex justify-between gap-2 text-[11px] text-muted tabular-nums">
          <span>{bars[0]?.t.endDate ? formatDate(bars[0].t.endDate) : ""}</span>
          {bars.length > 1 && bars.at(-1)?.t.endDate ? <span>{formatDate(bars.at(-1)!.t.endDate)}</span> : null}
        </div>
        {picked ? (
          <p className="mt-3 text-sm" aria-live="polite">
            <span className="font-medium">
              {formatPoints(picked.t.points ?? 0)} no {picked.rounds} ({picked.share}%){picked.ongoing ? " līdz šim" : ""}
            </span>
            <span className="text-muted">
              {" "}
              · {compactTournamentName(picked.t.name)}
              {picked.t.endDate ? ` · ${formatDates(picked.t.startDate, picked.t.endDate)}` : ""}
              {placeText(picked.t) ? ` · ${placeText(picked.t)} vieta${picked.t.provisional ? " (pagaidu)" : ""}` : ""}
              {picked.met ? " · norma izpildīta" : ""}
            </span>
          </p>
        ) : null}
      </section>
    </div>
  );
}

/** The season on a phone's Aktuālais: one line that opens Statistika. */
export function SeasonGlance({ dossier, onOpen }: { dossier: Dossier; onOpen: () => void }) {
  const tournaments = dossier.tournaments.filter((t) => t.games.some((g) => g.score != null) && t.points != null);
  const games = tournaments.flatMap((t) => t.games);
  const played = games.filter(isPlayed);
  if (!played.length) return null;
  const rate = scoreRate(games);
  const best = bestPlace(tournaments, dossier.today);
  return (
    <button type="button" onClick={onOpen} className="card flex w-full min-w-0 items-center gap-3 px-4 py-3 text-left">
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-muted">Kopā</span>
        <span className="block font-medium">
          {rate == null ? "" : `${rate}% punktu · `}
          {played.length} {plural(played.length, "partija", "partijas")}{best != null ? ` · labākā vieta ${best}.` : ""}
        </span>
      </span>
      <span className="shrink-0 text-sm font-medium text-pine">Statistika</span>
      <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
    </button>
  );
}
