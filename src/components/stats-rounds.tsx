import { useState } from "react";
import { byRound, opponentsByHalf, phaseFinding } from "@/lib/chess/insights";
import { formatPoints, plural } from "@/lib/chess/parse";
import type { Tournament } from "@/lib/chess/types";

/* Statistika: the halves headline and results by round number. */

/** Statistika's opening line: said only when the two halves of the tournaments clearly differ. */
export function PhaseHeadline({ tournaments }: { tournaments: Tournament[] }) {
  const finding = phaseFinding(tournaments);
  if (!finding) return null;
  const later = finding.better === "second";
  const [high, low] = later ? [finding.second, finding.first] : [finding.first, finding.second];
  return (
    <div className="max-w-3xl">
      <p className="font-display text-2xl leading-tight sm:text-3xl">
        Līdz šim turnīra {later ? "otrajā" : "pirmajā"} pusē Valters guvis vairāk punktu: <span className="text-pine">{high}%</span> pret {low}%{" "}
        {later ? "pirmajā" : "otrajā"}.
      </p>
      <p className="mt-1 text-sm text-muted">
        Pirmajā pusē {finding.firstGames} {plural(finding.firstGames, "partija", "partijas")}, otrajā {finding.secondGames}. Tik maz partiju, ka aina vēl var mainīties.
      </p>
    </div>
  );
}

/** Opponents' strength by half, and whether it explains the difference (only when it clearly could). */
function opponentNote(tournaments: Tournament[]): string {
  const opponents = opponentsByHalf(tournaments);
  if (opponents.first == null || opponents.second == null) return "";
  const base = `Pretinieku punkti turnīra beigās: pirmajā pusē vidēji ${opponents.first}%, otrajā ${opponents.second}%.`;
  const finding = phaseFinding(tournaments);
  if (!finding) return base;
  // Positive: the opponents in the better half were stronger, so they do not explain it.
  const tougher = finding.better === "second" ? opponents.second - opponents.first : opponents.first - opponents.second;
  const half = finding.better === "second" ? "Otrajā" : "Pirmajā";
  if (tougher >= 0) return `${base} ${half} pusē pretinieki nebija vājāki.`;
  if (tougher <= -5) return `${base} ${half} pusē pretinieki bija vājāki, un tas daļēji izskaidro atšķirību.`;
  return base;
}

/** Results by round number across the tournaments in the filter: the evidence under the headline. */
export function RoundChart({ tournaments }: { tournaments: Tournament[] }) {
  const [active, setActive] = useState<number | null>(null);
  const rows = byRound(tournaments);
  if (rows.length < 2) return null;
  const row = rows.find((item) => item.round === active) ?? null;
  const few = (games: number) => games < 3;
  const detail = row
    ? `${row.round}. kārta: ${formatPoints(row.score)} no ${row.games} (${row.rate}%)` +
      (row.opponents != null ? ` · pretinieku punkti turnīra beigās vidēji ${row.opponents}%` : "") +
      (few(row.games) ? " · maz partiju" : "") +
      "."
    : opponentNote(tournaments);
  return (
    <section className="card p-4 sm:px-5">
      <h3 className="text-xl">Pa kārtām</h3>
      <p className="mt-1 text-sm text-muted">
        Punktu procents katrā kārtā: visu turnīru 1. kārtas kopā un tā tālāk, tikai nospēlētās partijas. Pieskaries stabiņam.
      </p>
      <div className="mt-4 grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-2" onPointerLeave={(event) => event.pointerType === "mouse" && setActive(null)}>
        <div className="relative h-36 text-right text-[11px] text-muted tabular-nums" aria-hidden>
          <span className="absolute top-0 right-0 -translate-y-1/2">100%</span>
          <span className="absolute top-1/2 right-0 -translate-y-1/2">50%</span>
          <span className="absolute right-0 bottom-0 translate-y-1/2">0</span>
        </div>
        <div className="relative h-36">
          <div className="absolute inset-x-0 top-0 border-t border-line" aria-hidden />
          <div className="absolute inset-x-0 top-1/2 border-t border-line" aria-hidden />
          <div className="absolute inset-x-0 bottom-0 border-t border-line" aria-hidden />
          <ol className="relative flex h-full items-end">
            {rows.map((item) => (
              <li key={item.round} className="flex h-full min-w-0 flex-1">
                <button
                  type="button"
                  aria-label={`${item.round}. kārta: ${formatPoints(item.score)} no ${item.games}, ${item.rate}%`}
                  onPointerEnter={(event) => event.pointerType === "mouse" && setActive(item.round)}
                  onFocus={() => setActive(item.round)}
                  onClick={() => setActive(item.round)}
                  className="flex h-full w-full items-end justify-center px-0.5"
                >
                  <span
                    className={
                      "block w-full max-w-6 rounded-t-[4px] bg-chart transition-[filter] motion-reduce:transition-none " +
                      (few(item.games) ? "opacity-45 " : "") +
                      (active === item.round ? "brightness-125" : "")
                    }
                    style={{ height: `${Math.max(item.rate ?? 0, 1)}%` }}
                  />
                </button>
              </li>
            ))}
          </ol>
        </div>
        <span aria-hidden />
        <ol className="mt-1.5 flex text-center text-xs text-muted tabular-nums" aria-hidden>
          {rows.map((item) => (
            <li key={item.round} className="min-w-0 flex-1">
              {item.round}.
            </li>
          ))}
        </ol>
      </div>
      <p className="mt-3 min-h-10 text-sm" aria-live="polite">
        {detail}
      </p>
      <details className="mt-1">
        <summary className="cursor-pointer py-3 text-sm text-muted">Skaitļi tabulā</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[18rem] text-sm tabular-nums">
            <thead className="text-left text-muted">
              <tr>
                <th className="py-1 pr-3 font-normal">Kārta</th>
                <th className="py-1 pr-3 font-normal">Punkti</th>
                <th className="py-1 pr-3 font-normal">%</th>
                <th className="py-1 font-normal">Pretinieku punkti</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.round} className="border-t border-line">
                  <td className="py-1 pr-3">{item.round}.</td>
                  <td className="py-1 pr-3">
                    {formatPoints(item.score)} no {item.games}
                  </td>
                  <td className="py-1 pr-3">{item.rate}%</td>
                  <td className="py-1">{item.opponents != null ? `${item.opponents}%` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
