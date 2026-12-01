import { useEffect, useMemo, useState } from "react";
import { formatDate, formatPoints, rigaInstant } from "@/lib/chess/parse";
import { sportClass } from "@/lib/chess/insights";
import { currentClass, fidePath, nextClassStep, normFor, roundNorm, FIDE_MIN_GAMES } from "@/lib/chess/progress";
import type { Dossier, Game, Tournament } from "@/lib/chess/types";

const tidy = (name: string) => name.replace(/[“”"]/g, "").replace(/\s*\(\d{2}\.\d{2}\.\d{4}\)\s*$/, "").trim();

function played(tournament: Tournament): boolean {
  return tournament.games.some((game) => game.score != null);
}

function placeText(tournament: Tournament): string {
  const placing = tournament.placing;
  if (placing && placing.tied > 1) return `${placing.from}.–${placing.to}.`;
  return tournament.rank ? `${tournament.rank}.` : "—";
}

/** A plain line of facts at the top, like the bio block of a reference stats page. */
export function SeasonBio({ dossier }: { dossier: Dossier }) {
  const level = currentClass(dossier.tournaments);
  const step = nextClassStep(level.label);
  const next = dossier.tournaments
    .filter((t) => t.endDate && (t.startDate || t.endDate) > dossier.today)
    .sort((a, b) => ((a.startDate || a.endDate) < (b.startDate || b.endDate) ? -1 : 1))[0];
  const fide = fidePath(dossier.tournaments, dossier.today);
  const facts: Array<[string, string]> = [
    ["Sporta klase", level.label || "—"],
    ...(step ? ([["Nākamā klase", `${step.target} — ${formatPoints(roundNorm((step.percent / 100) * 8))} no 8 vai 1. vieta`]] as Array<[string, string]>) : []),
    ["Nākamais turnīrs", next ? `${formatDate(next.startDate || next.endDate)} · ${tidy(next.name)}` : "nav pieteikts"],
    ["FIDE ātrā šaha partijas", `${fide.counted.length} no ${FIDE_MIN_GAMES}`],
  ];
  return (
    <dl className="grid gap-x-6 gap-y-1 border-b border-line pb-4 text-sm sm:grid-cols-2">
      {facts.map(([label, value]) => (
        <div key={label} className="flex min-w-0 gap-2">
          <dt className="shrink-0 text-muted">{label}:</dt>
          <dd className="min-w-0 truncate font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function cellFor(game: Game | undefined, round: number, row: number) {
  const shade = (round + row) % 2 ? "sq-light" : "sq-dark";
  if (!game || game.score == null) return { cls: "sq sq-empty", text: "", color: undefined as string | undefined, label: `${round}. kārta: vēl nav` };
  const score = game.score;
  const unplayed = game.unplayed;
  const text =
    unplayed === "forfeit" ? (score >= 1 ? "+" : "−") : score >= 1 ? "1" : score > 0 ? "½" : "0";
  const cls = `sq ${shade}${score === 0 ? " sq-loss" : ""}${unplayed ? " sq-unplayed" : ""}`;
  const who = unplayed === "bye" ? "brīva kārta" : game.opponent;
  return { cls, text, color: game.color === "unknown" ? undefined : game.color, label: `${round}. kārta, ${who}: ${text}` };
}

/**
 * The season as a scoresheet: one row per tournament, one board square per round.
 * Tapping a row opens that tournament.
 */
export function SeasonGrid({ dossier, onOpen }: { dossier: Dossier; onOpen: (id: string) => void }) {
  const rows = dossier.tournaments.filter(played);
  if (!rows.length) return null;
  return (
    <section aria-labelledby="season-grid" className="min-w-0 rounded-md border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="season-grid" className="text-2xl">
          Partiju lapa
        </h2>
        <p className="text-xs text-muted">
          1 uzvara · ½ neizšķirts · 0 zaudējums · stūrītis — Valtera figūru krāsa
        </p>
      </div>
      <ol className="mt-4 grid grid-cols-1 gap-4">
        {rows.map((tournament, row) => {
          const rounds = Math.max(tournament.roundsScheduled ?? 0, ...tournament.games.map((game) => game.round));
          const byRound = new Map(tournament.games.map((game) => [game.round, game]));
          const norm = normFor(tournament);
          return (
            <li key={tournament.id} className="min-w-0">
              <button type="button" onClick={() => onOpen(tournament.id)} className="group block w-full min-w-0 text-left">
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate font-medium group-hover:underline">{tidy(tournament.name)}</span>
                  <span className="shrink-0 text-muted">{formatDate(tournament.endDate)}</span>
                </span>
                <span className="mt-1.5 flex items-center gap-3">
                  <span className="flex" aria-hidden>
                    {Array.from({ length: rounds }, (_, index) => {
                      const cell = cellFor(byRound.get(index + 1), index + 1, row);
                      return (
                        <span key={index} className={cell.cls} data-color={cell.color} title={cell.label}>
                          {cell.text}
                        </span>
                      );
                    })}
                  </span>
                  <span className="text-sm whitespace-nowrap">
                    <strong className="font-semibold">{formatPoints(tournament.points)}</strong>
                    <span className="text-muted">/{rounds}</span>
                    <span className="ml-2 text-muted">{placeText(tournament)}</span>
                    {norm?.met ? <span className="ml-2 rounded-[3px] border border-ink px-1 text-xs font-semibold">{norm.target}</span> : null}
                  </span>
                </span>
                <span className="sr-only">
                  {formatPoints(tournament.points)} no {rounds}, vieta {placeText(tournament)}
                  {norm?.met ? `, ${norm.target} klases norma` : ""}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

type SortKey = "date" | "points" | "rate" | "place";

/** Every tournament in one sortable table (Turnīri). */
export function SeasonTable({ tournaments, onOpen }: { tournaments: Tournament[]; onOpen: (id: string) => void }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "date", desc: true });
  const rows = useMemo(() => {
    const value = (t: Tournament): number => {
      const rounds = t.roundsScheduled ?? t.games.length;
      if (sort.key === "date") return Date.parse(t.endDate || t.startDate || "1970-01-01");
      if (sort.key === "points") return t.points ?? -1;
      if (sort.key === "rate") return rounds && t.points != null ? t.points / rounds : -1;
      return -(t.placing?.from ?? t.rank ?? 9999);
    };
    return [...tournaments].filter(played).sort((a, b) => (sort.desc ? value(b) - value(a) : value(a) - value(b)));
  }, [tournaments, sort]);
  if (!rows.length) return null;
  const header = (key: SortKey, label: string, className = "") => (
    <th className={className} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : undefined}>
      <button type="button" onClick={() => setSort((current) => ({ key, desc: current.key === key ? !current.desc : true }))}>
        {label}
        {sort.key === key ? (sort.desc ? " ↓" : " ↑") : ""}
      </button>
    </th>
  );
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <table className="stat-table min-w-[36rem]">
        <thead>
          <tr>
            {header("date", "Datums")}
            <th>Turnīrs</th>
            <th>Klase</th>
            {header("points", "Punkti", "num")}
            {header("rate", "%", "num")}
            {header("place", "Vieta", "num")}
            <th className="num">Dal.</th>
            <th>Norma</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => {
            const rounds = t.roundsScheduled ?? t.games.length;
            const norm = normFor(t);
            return (
              <tr key={t.id}>
                <td className="whitespace-nowrap">{formatDate(t.endDate)}</td>
                <td className="max-w-[16rem]">
                  <button type="button" onClick={() => onOpen(t.id)} className="text-left underline decoration-line underline-offset-2 hover:decoration-ink">
                    {tidy(t.name)}
                  </button>
                </td>
                <td className="whitespace-nowrap">{sportClass(t)?.replace(" sporta klase", " sp. kl.") ?? "—"}</td>
                <td className="num">
                  {formatPoints(t.points)}/{rounds}
                </td>
                <td className="num">{rounds && t.points != null ? Math.round((t.points / rounds) * 100) : "—"}</td>
                <td className="num">{placeText(t)}</td>
                <td className="num">{t.fieldSize ?? "—"}</td>
                <td className="whitespace-nowrap">{norm ? (norm.met ? `${norm.target} ✓` : norm.remaining ? "notiek" : `−${formatPoints(norm.shortBy)}`) : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Seconds ticking down to the next round, in the last three hours before it. */
export function RoundClock({ day, time }: { day?: string; time: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  if (!day || !time || now == null) return null;
  const start = rigaInstant(day, time);
  if (start == null) return null;
  const left = Math.floor((start - now) / 1000);
  if (left <= 0 || left > 3 * 3600) return null;
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    <p className="mt-3 text-sm" style={{ color: "var(--color-on-pine)" }}>
      Līdz sākumam{" "}
      <span className="font-semibold text-white tabular-nums">
        {pad(Math.floor(left / 3600))}:{pad(Math.floor((left % 3600) / 60))}:{pad(left % 60)}
      </span>
    </p>
  );
}

