import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatDate, isPlayed } from "@/lib/chess/parse";
import { scoreRate } from "@/lib/chess/stats";
import type { Dossier, Tournament } from "@/lib/chess/types";

/* Aktuālais side panels: the calendar (next tournament, clock, month) and the season numbers. */

const MONTHS = ["janvāris", "februāris", "marts", "aprīlis", "maijs", "jūnijs", "jūlijs", "augusts", "septembris", "oktobris", "novembris", "decembris"];
const WEEKDAYS = ["P", "O", "T", "C", "Pk", "S", "Sv"];
const WEEKDAY_NAMES = ["Svētdiena", "Pirmdiena", "Otrdiena", "Trešdiena", "Ceturtdiena", "Piektdiena", "Sestdiena"];

const iso = (year: number, month: number, day: number) =>
  `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

function inDays(days: number): string {
  if (days <= 0) return "šodien";
  if (days === 1) return "rīt";
  return `pēc ${days} d`;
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

const tidy = (name: string) => name.replace(/[“”"]/g, "").replace(/\s*\(\d{2}\.\d{2}\.\d{4}\)\s*$/, "");

/** Tournaments Valters is entered in that have not started yet, nearest first. */
function enteredAhead(dossier: Dossier): Tournament[] {
  return dossier.tournaments
    .filter((t) => t.endDate && (t.startDate || t.endDate) > dossier.today)
    .sort((a, b) => ((a.startDate || a.endDate) < (b.startDate || b.endDate) ? -1 : 1));
}

/** An analog clock with the current time; drawn only in the browser (the server's time would be wrong). */
function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const ticks = useMemo(
    () =>
      Array.from({ length: 60 }, (_, i) => {
        const a = (i * Math.PI) / 30;
        const major = i % 5 === 0;
        const r1 = major ? 46 : 49;
        return { x1: 60 + r1 * Math.sin(a), y1: 60 - r1 * Math.cos(a), x2: 60 + 52 * Math.sin(a), y2: 60 - 52 * Math.cos(a), major };
      }),
    [],
  );
  const hour = now ? (now.getHours() % 12) * 30 + now.getMinutes() / 2 : 0;
  const minute = now ? now.getMinutes() * 6 : 0;
  return (
    <svg viewBox="0 0 120 120" className="block h-auto w-full" aria-hidden>
      <g stroke="currentColor" strokeLinecap="round">
        {ticks.map(({ major, ...line }, i) => (
          <line key={i} {...line} strokeWidth={major ? 1.6 : 0.6} opacity={major ? 0.9 : 0.35} />
        ))}
      </g>
      {now ? (
        <>
          <line x1="60" y1="60" x2="60" y2="28" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" transform={`rotate(${hour} 60 60)`} />
          <line x1="60" y1="60" x2="60" y2="17" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" transform={`rotate(${minute} 60 60)`} />
        </>
      ) : null}
      <circle cx="60" cy="60" r="4" className="fill-pine" />
    </svg>
  );
}

function NextCard({ dossier }: { dossier: Dossier }) {
  const next = enteredAhead(dossier)[0];
  const date = next ? next.startDate || next.endDate : "";
  const day = date ? new Date(`${date}T12:00:00Z`) : null;
  return (
    <div className="card grid grid-cols-[88px_minmax(0,1fr)] items-center gap-4 p-4 sm:grid-cols-[120px_minmax(0,1fr)] sm:p-5">
      <div className="text-ink">
        <Clock />
      </div>
      <div className="min-w-0">
        <p className="text-sm text-muted">Nākamais turnīrs</p>
        {next && day ? (
          <>
            <p className="font-display text-3xl leading-tight tabular-nums sm:text-4xl">{inDays(daysBetween(dossier.today, date))}</p>
            <p className="mt-1 text-sm text-muted">
              {WEEKDAY_NAMES[day.getUTCDay()]}, {day.getUTCDate()}. {MONTHS[day.getUTCMonth()]}
            </p>
            <p className="mt-0.5 text-sm leading-snug">{tidy(next.name)}</p>
          </>
        ) : (
          <p className="mt-1 text-lg">Nav pieteikts</p>
        )}
      </div>
    </div>
  );
}

/** One month, Monday first: today, tournaments he is entered in, and other open tournaments. */
function MonthCalendar({ dossier }: { dossier: Dossier }) {
  const [year0, month0] = dossier.today.split("-").map(Number);
  const [shift, setShift] = useState(0);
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
  return (
    <div>
      <div className="mt-6 mb-3 flex items-center justify-between px-1">
        <p className="text-muted" aria-live="polite">
          {title}
        </p>
        <div className="flex gap-1">
          <button type="button" onClick={() => setShift((v) => v - 1)} aria-label="Iepriekšējais mēnesis" className="inline-flex size-9 items-center justify-center rounded-full">
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <button type="button" onClick={() => setShift((v) => v + 1)} aria-label="Nākamais mēnesis" className="inline-flex size-9 items-center justify-center rounded-full">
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
                  const look = today
                    ? "bg-pine text-white font-semibold"
                    : mark?.kind === "entered"
                      ? "bg-bg-deep font-semibold"
                      : cell.out
                        ? "text-muted/60"
                        : "";
                  const label = [today ? "šodien" : "", ...(mark?.names ?? [])].filter(Boolean).join(" · ");
                  return (
                    <td key={cell.iso} className="py-0.5">
                      <span title={label || undefined} className={"relative mx-auto grid size-9 place-items-center rounded-[11px] text-[15px] " + look}>
                        {cell.day}
                        {mark && !today ? (
                          <span aria-hidden className={"absolute bottom-1 size-1 rounded-full " + (mark.kind === "entered" ? "bg-pine" : "bg-muted/60")} />
                        ) : null}
                        {label ? <span className="sr-only">, {label}</span> : null}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px] bg-pine" aria-hidden /> šodien
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px] bg-bg-deep ring-1 ring-muted/40" aria-hidden /> Valtera turnīrs
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-muted/60" aria-hidden /> cits atvērts turnīrs
        </span>
      </p>
    </div>
  );
}

export function CalendarPanel({ dossier }: { dossier: Dossier }) {
  return (
    <div className="grid">
      <NextCard dossier={dossier} />
      <MonthCalendar dossier={dossier} />
    </div>
  );
}

/** The season at a glance: score, best place and form, over every tournament with results. */
export function SeasonNumbers({ dossier }: { dossier: Dossier }) {
  const tournaments = dossier.tournaments.filter((t) => t.games.some((g) => g.score != null));
  const ordered = [...tournaments]
    .sort((a, b) => ((a.startDate || a.endDate) < (b.startDate || b.endDate) ? -1 : 1))
    .flatMap((t) => t.games.filter((g) => g.score != null).sort((a, b) => a.round - b.round));
  const played = ordered.filter(isPlayed);
  const rate = scoreRate(ordered);
  const recent = played.slice(-10);
  const recentRate = scoreRate(recent);
  const wins = played.filter((g) => (g.score ?? 0) >= 1).length;
  const draws = played.filter((g) => g.score === 0.5).length;
  const best = [...tournaments]
    .filter((t) => t.rank != null && t.rank > 0)
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || (b.fieldSize ?? 0) - (a.fieldSize ?? 0))[0];
  if (!played.length) return <p className="text-sm text-muted">Partiju ar rezultātu vēl nav.</p>;
  return (
    <div className="grid gap-3">
      <div className="card px-5 py-4">
        <p className="text-sm text-muted">Punkti no iespējamajiem</p>
        <p className="mt-1 font-display text-5xl leading-none tabular-nums">{rate == null ? "—" : `${rate}%`}</p>
        <p className="mt-2 text-sm text-muted">
          {tournaments.length} turnīri · {played.length} partijas · {wins}–{draws}–{played.length - wins - draws}
        </p>
      </div>
      <div className="card px-5 py-4">
        <p className="text-sm text-muted">Labākā vieta</p>
        {best ? (
          <>
            <p className="mt-1 font-display text-5xl leading-none tabular-nums">
              {best.rank}.{best.fieldSize ? <span className="font-sans text-lg text-muted"> no {best.fieldSize}</span> : null}
            </p>
            <p className="mt-2 text-sm text-muted">
              {tidy(best.name)}
              {best.endDate ? ` · ${formatDate(best.endDate)}` : ""}
            </p>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted">Vietas vēl nav publicētas.</p>
        )}
      </div>
      <div className="card px-5 py-4">
        <p className="text-sm text-muted">Forma</p>
        <p className="mt-1 font-display text-4xl leading-none tabular-nums">{recentRate == null ? "—" : `${recentRate}%`}</p>
        <p className="mt-2 text-sm text-muted">
          pēdējās {recent.length} partijās{rate != null && recentRate != null ? ` (kopā ${rate}%)` : ""}
        </p>
      </div>
    </div>
  );
}
