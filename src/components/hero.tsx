import { useEffect, useState } from "react";
import { formatPoints, rigaInstant } from "@/lib/chess/parse";
import { currentClass, nextClassStep, roundNorm } from "@/lib/chess/progress";
import type { Dossier } from "@/lib/chess/types";

/* ---------- Hero: the page's first line on a day without a tournament ---------- */

export function Hero({ dossier }: { dossier: Dossier }) {
  const level = currentClass(dossier.tournaments);
  const step = nextClassStep(level.label);
  // Only a tournament Valters is actually entered in (it is in his own chess-results search);
  // the federation's list of open tournaments is not his schedule.
  const next = dossier.tournaments
    .filter((t) => t.endDate && (t.startDate || t.endDate) > dossier.today)
    .map((t) => ({ date: t.startDate || t.endDate, rounds: t.roundsScheduled }))
    .sort((a, b) => (a.date < b.date ? -1 : 1))[0];
  // The entered tournament's own round count when it is published; 8 is the usual length otherwise.
  const rounds = next?.rounds && next.rounds > 0 ? next.rounds : null;
  return (
    <section className="min-w-0" aria-labelledby="hero-title">
      <h2 id="hero-title" className="display-xl">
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
