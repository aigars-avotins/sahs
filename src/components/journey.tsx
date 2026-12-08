import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, CalendarDays } from "lucide-react";
import { formatDate, formatPoints, isPlayed, rigaInstant } from "@/lib/chess/parse";
import { bestPlace, currentClass, fidePath, nextClassStep, normFor, roundNorm, FIDE_MIN_GAMES } from "@/lib/chess/progress";
import { clamp, easeOutCubic, prefersReducedMotion, range, useDrive } from "@/lib/motion";
import type { Dossier, Tournament } from "@/lib/chess/types";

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
    <section className="pt-1 pb-2" aria-labelledby="hero-title">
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
      <div className="mt-5 flex flex-wrap gap-3">
        <a href="#cels" className="pill bg-pine text-white">
          <ArrowDown className="size-4" aria-hidden /> Valtera ceļš
        </a>
        {dossier.upcoming.length ? (
          <a href="#nakamie" className="pill border border-line">
            <CalendarDays className="size-4" aria-hidden /> Nākamie turnīri
          </a>
        ) : null}
      </div>
    </section>
  );
}

/* ---------- The scroll moment: the season drawn as a route ---------- */

type Station = {
  key: string;
  title: string;
  date: string;
  points: number;
  rounds: number;
  place: string;
  /** "IV", "III" when this tournament's class norm was met here. */
  gate: string;
  note: string;
  goal: boolean;
};

const byDate = (a: Tournament, b: Tournament) => ((a.startDate || a.endDate) < (b.startDate || b.endDate) ? -1 : 1);

function stationsOf(dossier: Dossier): Station[] {
  const played = dossier.tournaments
    .filter((t) => t.games.some((game) => game.score != null) && t.points != null)
    .sort(byDate)
    .map((t): Station => {
      const norm = normFor(t);
      const place = t.placing && t.placing.tied > 1 ? `${t.placing.from}.–${t.placing.to}.` : t.rank ? `${t.rank}.` : "—";
      return {
        key: t.id,
        title: t.name.replace(/[“”"]/g, "").replace(/\s*\(\d{2}\.\d{2}\.\d{4}\)\s*$/, ""),
        date: t.endDate,
        points: t.points ?? 0,
        rounds: t.roundsScheduled ?? t.games.length,
        place: `${place} vieta${t.fieldSize ? ` no ${t.fieldSize}` : ""}`,
        gate: norm?.met ? norm.target : "",
        note: norm
          ? norm.met
            ? `${norm.target} klases norma izpildīta`
            : norm.remaining
              ? `${norm.target} klases normai vajag vēl ${formatPoints(norm.toGo)}`
              : `${norm.target} klases normai pietrūka ${formatPoints(norm.shortBy)}`
          : "",
        goal: false,
      };
    });
  const step = nextClassStep(currentClass(dossier.tournaments).label);
  if (step && played.length) {
    played.push({
      key: "goal",
      title: `${step.target} sporta klase`,
      date: "",
      points: 0,
      rounds: 0,
      place: "",
      gate: step.target,
      note: `${step.percent}% vai 1. vieta ${step.tournamentFor} turnīrā`,
      goal: true,
    });
  }
  return played;
}

type Layout = "wide" | "tall";

function nodesFor(count: number, layout: Layout): Array<{ x: number; y: number }> {
  const steps = Math.max(1, count - 1);
  return Array.from({ length: count }, (_, i) =>
    layout === "wide" ? { x: 50 + (i * 900) / steps, y: i % 2 ? 250 : 120 } : { x: i % 2 ? 250 : 90, y: 40 + (i * 470) / steps },
  );
}

function legPath(a: { x: number; y: number }, b: { x: number; y: number }, layout: Layout): string {
  if (layout === "wide") {
    const mx = (a.x + b.x) / 2;
    return `M${a.x} ${a.y} C${mx} ${a.y} ${mx} ${b.y} ${b.x} ${b.y}`;
  }
  const my = (a.y + b.y) / 2;
  return `M${a.x} ${a.y} C${a.x} ${my} ${b.x} ${my} ${b.x} ${b.y}`;
}

// Beats, as windows of the stage's scroll progress:
// 0.00–0.04  the empty route waits (ghost line only)
// 0.04–0.94  the legs draw one after another; the knight rides the active leg, counters follow it
// 0.94–1.00  hold on the goal before the page continues
const WINDOW: [number, number] = [0.04, 0.94];
const VH_PER_LEG = 42;

export function Journey({ dossier }: { dossier: Dossier }) {
  const stations = useMemo(() => stationsOf(dossier), [dossier]);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [active, setActive] = useState(0);
  const section = useRef<HTMLElement>(null);
  const legs = useRef<Array<SVGPathElement | null>>([]);
  const rider = useRef<SVGGElement>(null);
  const pointsOut = useRef<HTMLSpanElement>(null);
  const gamesOut = useRef<HTMLSpanElement>(null);
  const bars = useRef<HTMLDivElement>(null);
  const activeRef = useRef(-1);

  useEffect(() => {
    const query = window.matchMedia("(min-width: 768px)");
    const pick = () => setLayout(query.matches ? "wide" : "tall");
    pick();
    query.addEventListener?.("change", pick);
    return () => query.removeEventListener?.("change", pick);
  }, []);

  const played = stations.filter((station) => !station.goal);
  const cumPoints = played.reduce<number[]>((list, s) => [...list, (list.at(-1) ?? 0) + s.points], []);
  const cumGames = played.reduce<number[]>((list, s) => [...list, (list.at(-1) ?? 0) + s.rounds], []);
  const legCount = Math.max(1, stations.length - 1);

  useDrive(
    section,
    (p) => {
      const u = range(p, ...WINDOW) * legCount;
      const current = clamp(Math.floor(u), 0, legCount - 1);
      legs.current.forEach((path, i) => {
        if (!path) return;
        const k = easeOutCubic(clamp(u - i));
        path.style.strokeDashoffset = String(1 - k);
        if (i === current && rider.current) {
          const point = path.getPointAtLength(path.getTotalLength() * k);
          rider.current.setAttribute("transform", `translate(${point.x} ${point.y})`);
        }
      });
      // Counters follow the leg being drawn, so the number and the line agree.
      const reached = clamp(Math.floor(u + 0.001), 0, stations.length - 1);
      const k = easeOutCubic(clamp(u - Math.floor(u)));
      const at = (list: number[], index: number) => list[clamp(index, 0, list.length - 1)] ?? 0;
      const from = Math.min(reached, played.length - 1);
      const to = Math.min(reached + 1, played.length - 1);
      if (pointsOut.current) {
        const value = at(cumPoints, from) + (at(cumPoints, to) - at(cumPoints, from)) * (reached + 1 < stations.length ? k : 0);
        pointsOut.current.textContent = formatPoints(Math.round(value * 2) / 2);
      }
      if (gamesOut.current) {
        const value = at(cumGames, from) + (at(cumGames, to) - at(cumGames, from)) * (reached + 1 < stations.length ? k : 0);
        gamesOut.current.textContent = String(Math.round(value));
      }
      const shown = clamp(Math.round(u), 0, stations.length - 1);
      if (shown !== activeRef.current) {
        activeRef.current = shown;
        setActive(shown);
        bars.current?.querySelectorAll("span").forEach((bar, i) => bar.setAttribute("data-on", String(i <= shown)));
      }
    },
    [layout, stations.length],
  );

  if (stations.length < 2) return null;

  const goTo = (index: number) => {
    const el = section.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const travel = el.offsetHeight - window.innerHeight;
    const p = WINDOW[0] + (index / legCount) * (WINDOW[1] - WINDOW[0]);
    window.scrollTo({ top: top + p * travel + 2, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  const station = stations[active] ?? stations[0];

  // Before the layout is known (server render, no JavaScript): a plain list, never a blank stage.
  if (!layout) {
    return (
      <section id="cels" aria-labelledby="cels-title" className="rounded-[28px] border border-line bg-surface p-5">
        <h2 id="cels-title" className="display-lg">
          Valtera <em className="serif-word">ceļš</em>
        </h2>
        <ol className="mt-3 grid gap-1 text-sm">
          {stations.map((s) => (
            <li key={s.key}>
              {s.goal ? `Mērķis: ${s.title}` : `${formatDate(s.date)} · ${s.title} · ${formatPoints(s.points)}/${s.rounds}`}
            </li>
          ))}
        </ol>
      </section>
    );
  }

  const nodes = nodesFor(stations.length, layout);
  const box = layout === "wide" ? "0 0 1000 370" : "0 0 340 550";
  return (
    <section
      id="cels"
      ref={section}
      aria-labelledby="cels-title"
      className="relative -mx-4 min-w-0 sm:-mx-6"
      style={{ height: `calc(100svh + ${legCount * VH_PER_LEG}svh)` }}
    >
      <div className="sticky top-0 flex h-[100svh] w-full flex-col overflow-hidden px-4 pt-32 pb-6 sm:px-6">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="readout text-pine" aria-hidden>
              {legCount} posmi līdz mērķim
            </p>
            <h2 id="cels-title" className="display-lg mt-1">
              Valtera <em className="serif-word">ceļš</em>
            </h2>
          </div>
          <p className="readout hidden text-right sm:block" aria-hidden>
            Punkti <span ref={pointsOut} className="text-ink">0</span> · Partijas <span ref={gamesOut} className="text-ink">0</span>
          </p>
        </div>

        <svg viewBox={box} className="mt-3 min-h-0 w-full max-w-full flex-1" role="img" aria-label={`Turnīri pēc kārtas: ${stations.map((s) => s.title).join(", ")}.`}>
          <g fill="none" stroke="var(--color-line)" strokeWidth="2" strokeDasharray="3 7">
            {nodes.slice(1).map((node, i) => (
              <path key={i} d={legPath(nodes[i], node, layout)} />
            ))}
          </g>
          <g fill="none" strokeWidth="3" strokeLinecap="round">
            {nodes.slice(1).map((node, i) => (
              <path
                key={i}
                ref={(el) => {
                  legs.current[i] = el;
                }}
                d={legPath(nodes[i], node, layout)}
                pathLength={1}
                strokeDasharray="1 1"
                strokeDashoffset="1"
                stroke="var(--color-pine)"
                opacity={stations[i + 1]?.goal ? 0.45 : 1}
              />
            ))}
          </g>
          {nodes.map((node, i) => {
            const s = stations[i];
            const on = i <= active;
            const labelY = layout === "wide" ? (i % 2 ? node.y + 34 : node.y - 22) : node.y + 5;
            const labelX = layout === "wide" ? node.x : i % 2 ? node.x - 22 : node.x + 22;
            const anchor = layout === "wide" ? "middle" : i % 2 ? "end" : "start";
            return (
              <g
                key={s.key}
                role="button"
                tabIndex={0}
                aria-label={`${s.title}${s.goal ? "" : `, ${formatPoints(s.points)} no ${s.rounds}`}`}
                className="journey-node"
                data-on={on}
                onClick={() => goTo(i)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    goTo(i);
                  }
                }}
              >
                <circle cx={node.x} cy={node.y} r="22" fill="transparent" />
                {s.goal ? (
                  <circle cx={node.x} cy={node.y} r="13" className="journey-goal" strokeDasharray="3 4" />
                ) : (
                  <circle cx={node.x} cy={node.y} r={i === active ? 9 : 7} className="journey-dot" />
                )}
                {s.gate ? (
                  <g transform={`translate(${node.x} ${layout === "wide" ? (i % 2 ? node.y - 34 : node.y + 30) : node.y - 26})`}>
                    <rect x="-17" y="-11" width="34" height="20" rx="10" className={s.goal ? "journey-gate-goal" : "journey-gate"} />
                    <text y="3.5" textAnchor="middle" className="journey-gate-text">
                      {s.gate}
                    </text>
                  </g>
                ) : null}
                <text x={labelX} y={labelY} textAnchor={anchor} className="journey-label">
                  {s.goal ? "mērķis" : formatPoints(s.points)}
                </text>
              </g>
            );
          })}
          <g ref={rider} className="journey-rider" aria-hidden transform={`translate(${nodes[0].x} ${nodes[0].y})`}>
            <circle r="17" className="journey-rider-halo" />
            <circle r="13" fill="var(--color-pine)" />
            <image href="/pieces/wN.svg" x="-9" y="-9" width="18" height="18" />
          </g>
        </svg>

        <div className="mt-3 min-h-[5.5rem] w-full min-w-0" aria-live="polite">
          <p className="readout">{station.goal ? "Nākamais mērķis" : formatDate(station.date)}</p>
          <p className="mt-1 truncate font-display text-xl">{station.title}</p>
          <p className="text-sm text-muted">
            {station.goal ? station.note : [`${formatPoints(station.points)} no ${station.rounds}`, station.place, station.note].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div ref={bars} className="journey-bars mt-3 flex gap-1" aria-hidden>
          {stations.map((s) => (
            <span key={s.key} data-on="false" />
          ))}
        </div>
        <p className="readout mt-2 sm:hidden" aria-hidden>
          Punkti <span className="text-ink">{formatPoints(cumPoints.at(-1) ?? 0)}</span> · Partijas{" "}
          <span className="text-ink">{cumGames.at(-1) ?? 0}</span>
        </p>
      </div>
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
