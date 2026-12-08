import { useEffect, useState } from "react";
import { formatDate, formatPoints, isPlayed, rigaInstant } from "@/lib/chess/parse";
import { bestPlace, currentClass, fidePath, nextClassStep, roundNorm, FIDE_MIN_GAMES } from "@/lib/chess/progress";
import type { Dossier } from "@/lib/chess/types";

/* ---------- Hero: the page's first line on a day without a tournament ---------- */

function daysUntil(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

function inDays(days: number): string {
  if (days <= 0) return "šodien";
  if (days === 1) return "rīt";
  return `pēc ${days} d`;
}

export function Hero({ dossier }: { dossier: Dossier }) {
  const level = currentClass(dossier.tournaments);
  const step = nextClassStep(level.label);
  // Only a tournament Valters is actually entered in (it is in his own chess-results search);
  // the federation's list of open tournaments is not his schedule.
  const next = dossier.tournaments
    .filter((t) => t.endDate && (t.startDate || t.endDate) > dossier.today)
    .map((t) => ({ name: t.name, date: t.startDate || t.endDate, rounds: t.roundsScheduled }))
    .sort((a, b) => (a.date < b.date ? -1 : 1))[0];
  const fide = fidePath(dossier.tournaments, dossier.today);
  const year = dossier.today.slice(0, 4);
  const thisYear = dossier.tournaments.filter((t) => t.endDate.startsWith(year) && t.games.some((g) => g.score != null));
  const games = thisYear.flatMap((t) => t.games).filter(isPlayed).length;
  const best = bestPlace(thisYear);
  // The entered tournament's own round count when it is published; 8 is the usual length otherwise.
  const rounds = next?.rounds && next.rounds > 0 ? next.rounds : null;
  return (
    <section className="min-w-0" aria-labelledby="hero-title">
      <p className="readout text-pine">
        Sezona {year} · {thisYear.length} turnīri · {games} partijas
      </p>
      <h2 id="hero-title" className="display-xl mt-3">
        {step ? (
          <>
            Valters ceļā uz <em className="serif-word">{step.target}</em> klasi
          </>
        ) : (
          <>
            Valtera <em className="serif-word">šaha</em> ceļš
          </>
        )}
      </h2>
      {step ? (
        <p className="mt-3 max-w-xl text-lg text-muted">
          Vajag {step.percent}% punktu vienā {step.tournamentFor} turnīrā: {rounds ?? 8} kārtās{rounds ? " (kā nākamajā turnīrā)" : ""} tie ir{" "}
          {formatPoints(roundNorm((step.percent / 100) * (rounds ?? 8)))} punkti, vai arī jāizcīna 1. vieta.
        </p>
      ) : null}
      <dl className="mt-5 grid grid-cols-3 gap-2">
        <div className="tile">
          <dt className="readout">Nākamais</dt>
          <dd className="tile-value">{next ? inDays(daysUntil(dossier.today, next.date)) : "—"}</dd>
          <dd className="tile-note">{next ? `${formatDate(next.date).slice(0, 5)} · pieteikts` : "nav pieteikts"}</dd>
        </div>
        <div className="tile">
          <dt className="readout">FIDE</dt>
          <dd className="tile-value">
            {fide.counted.length}/{FIDE_MIN_GAMES}
          </dd>
          <dd className="tile-note">partijas līdz reitingam</dd>
        </div>
        <div className="tile">
          <dt className="readout">Labākā</dt>
          <dd className="tile-value">{best != null ? `${best}.` : "—"}</dd>
          <dd className="tile-note">vieta {year}. gadā</dd>
        </div>
      </dl>
    </section>
  );
}

/* ---------- A ticking clock to the next round ---------- */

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
    <p className="readout mt-3" style={{ color: "var(--color-on-pine)" }} aria-hidden>
      Līdz sākumam <span className="text-white">T− {pad(Math.floor(left / 3600))}:{pad(Math.floor((left % 3600) / 60))}:{pad(left % 60)}</span>
    </p>
  );
}
