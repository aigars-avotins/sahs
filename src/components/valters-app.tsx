import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Bell,
  BellRing,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudOff,
  Flag,
  ExternalLink,
  MapPin,
  RefreshCw,
  Search,
  Sun,
  Moon,
  Copy,
  Trophy,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { Rook } from "@/components/rook";
import { Hero, RoundClock } from "@/components/hero";
import { CalendarPanel, NextCard, SeasonGlance, SeasonNumbers } from "@/components/panels";
import { PhaseHeadline, RoundChart } from "@/components/stats-rounds";
import { flashTo, useReveals } from "@/lib/motion";
import { ClassCard, FideCard, GoalLine, ProgressLines, NormLine, OppDay, PlaceShare, SeriesCard, ShareButton, Timetable, UpcomingList, WinProjection, YearCard } from "@/components/extras";
import {
  ALERT_KEY,
  freshPairings,
  pairingMessages,
  pairingKeys,
  rememberPairings,
  shouldWatch,
  showPairingNotification,
  storedPairings,
  unlockSound,
} from "@/lib/chess/alerts";
import { PLAYER } from "@/lib/chess/config";
import { allRoundsDone, colourOutlook, isRunning, placeText, roundsSoFar } from "@/lib/chess/progress";
import { getDossier } from "@/lib/chess/dossier";
import { keepOfflineCopy } from "@/lib/offline";
import { PUSH_KINDS_KEY, disablePush, enablePush } from "@/lib/push/client";
import { chessResultsHref } from "@/lib/chess/source-url";
import {
  boardSplit,
  classProgress,
  filterTournaments,
  halvesSplit,
  rateOf,
  recordOf,
  repeatOpponents,
  resultsByTournament,
  sportClass,
  streaksOf,
  strengthSplit,
  tournamentYears,
  unplayedCounts,
  type PaceFilter,
  type Streaks,
  type Tally,
} from "@/lib/chess/insights";
import {
  dayStatus,
  displayTournamentName,
  foldName,
  formatDate,
  formatDates,
  formatPoints,
  formatStamp,
  byeLine,
  byeName,
  isBye,
  isPlayed,
  isoDate,
  personName,
  pointsText,
  rigaInstant,
  compactTournamentName,
  colorWord,
  meetings,
  resultWord,
  plural,
} from "@/lib/chess/parse";
import { paceOf, scopedDossier, scoreRate } from "@/lib/chess/stats";
import { safeStorage } from "@/lib/storage";
import type { Dossier, Game, GameResult, LoadResult, NextGame, Opponent, OpponentGlance, PieceColor, Tournament } from "@/lib/chess/types";

const DISPLAY_NAME = PLAYER.displayName;

function freshnessLabel(iso: string, now: number): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "nav zināms";
  const mins = Math.max(0, Math.round((now - then) / 60_000));
  if (mins < 1) return "tikko";
  if (mins < 60) return `pirms ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `pirms ${hours} h`;
  return `pirms ${Math.floor(hours / 24)} d`;
}

/** "1 punkts ieskaitīts"; nothing for 0 points or before the points are entered. */
function byeNote(points: number | null | undefined): string | undefined {
  return points != null && points > 0 ? `${pointsText(points)} ieskaitīts` : undefined;
}

function statusClass(label: string | null): string {
  if (label === "Notiek") return "bg-pine text-white";
  return "bg-bg-deep text-muted";
}

/** "Notiek" or "Gaidāms". A finished tournament has a date and a place; a label on every card would say nothing. */
function eventLabel(tournament: Tournament, today: string): string | null {
  if (tournament.nextGame || tournament.awaitingPairing) return "Notiek";
  if (!tournament.endDate || isOver(tournament)) return null;
  const status = dayStatus(tournament.endDate, today, tournament.startDate) as string;
  if (status === "today" || status === "live") return "Notiek";
  if (status === "upcoming") return "Gaidāms";
  return null;
}

/** Every round is played and the place is final, even if it is still the same day. */
function isOver(tournament: Tournament): boolean {
  return allRoundsDone(tournament) && !tournament.provisional;
}

function maxPoints(tournament: Tournament): { value: number; playedOnly: boolean } | null {
  if (tournament.roundsScheduled && tournament.roundsScheduled > 0) {
    return { value: tournament.roundsScheduled, playedOnly: false };
  }
  const scored = tournament.games.filter((game) => game.score != null).length;
  return scored > 0 ? { value: scored, playedOnly: true } : null;
}

type PageTab = "now" | "near" | "all" | "opponents" | "stats";

const PAGE_TABS: { id: PageTab; label: string; icon: LucideIcon; hash: string }[] = [
  { id: "now", label: "Aktuālais", icon: Clock, hash: "" },
  { id: "near", label: "Tuvākie", icon: Flag, hash: "#tuvakie" },
  { id: "all", label: "Turnīri", icon: Trophy, hash: "#turniri" },
  { id: "opponents", label: "Pretinieki", icon: Users, hash: "#pretinieki" },
  { id: "stats", label: "Statistika", icon: BarChart3, hash: "#statistika" },
];

/**
 * The open section, kept in the address (#statistika): Back returns to the previous section instead
 * of leaving the page, a reload stays where it was, and a section can be sent as a link.
 */
function usePageTab(): [PageTab, (tab: PageTab) => void] {
  const [tab, setTab] = useState<PageTab>("now");
  useEffect(() => {
    const read = () => setTab(PAGE_TABS.find((item) => item.hash === window.location.hash)?.id ?? "now");
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const open = useCallback((next: PageTab) => {
    const hash = PAGE_TABS.find((item) => item.id === next)?.hash ?? "";
    // The browser's own pushState: the router wraps history.pushState and would load the data again.
    if (hash !== window.location.hash) History.prototype.pushState.call(window.history, window.history.state, "", hash || "/");
    setTab(next);
  }, []);
  return [tab, open];
}

type AlertState = {
  enabled: boolean;
  note: string;
  clearNote: () => void;
  toggle: () => void;
  /** This phone wants only the next opponent, not results and day summaries. */
  onlyPairings: boolean;
  setOnlyPairings: (value: boolean) => void;
};

/** Client refresh during a tournament; the server's own source interval is the real limit. */
const LIVE_REFRESH_MS = 20_000;

function usePairingAlerts(dossier: Dossier | null, refreshQuiet: () => Promise<void>): AlertState {
  const [enabled, setEnabled] = useState(false);
  const [note, setNote] = useState("");
  const [onlyPairings, setOnly] = useState(false);
  useEffect(() => setOnly(safeStorage.get(PUSH_KINDS_KEY) === "pairings"), []);
  function setOnlyPairings(value: boolean) {
    if (value) safeStorage.set(PUSH_KINDS_KEY, "pairings");
    else safeStorage.remove(PUSH_KINDS_KEY);
    setOnly(value);
    // The server keeps the choice with the subscription: tell it now.
    if (enabled) void enablePush();
  }
  const signature = dossier ? pairingKeys(dossier).join("\n") : "";
  const watching = dossier ? shouldWatch(dossier) : false;

  useEffect(() => {
    if (typeof window === "undefined" || typeof Notification === "undefined") return;
    const on = safeStorage.get(ALERT_KEY) === "1" && Notification.permission === "granted";
    setEnabled(on);
    // Renews the closed-page subscription (a new site key, a server that lost it); quiet on failure.
    if (on) void enablePush();
  }, []);

  // During a tournament the page refreshes itself so a new pairing shows up without a tap:
  // while it is on screen, and also in the background when notifications are on.
  useEffect(() => {
    if (!watching) return;
    const tick = () => {
      if (document.visibilityState === "visible" || enabled) void refreshQuiet();
    };
    const id = window.setInterval(tick, LIVE_REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshQuiet();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, watching, refreshQuiet]);

  useEffect(() => {
    if (!enabled || !dossier) return;
    const current = pairingKeys(dossier);
    const fresh = freshPairings(storedPairings(), current);
    if (storedPairings() == null) {
      rememberPairings(current);
      return;
    }
    rememberPairings(current);
    const messages = pairingMessages(dossier);
    for (const key of fresh) {
      const message = messages.find((item) => item.key === key);
      if (message) void showPairingNotification(message.title, message.body);
    }
  }, [enabled, signature, dossier]);

  async function toggle() {
    if (enabled) {
      safeStorage.remove(ALERT_KEY);
      setEnabled(false);
      setNote("Paziņojumi izslēgti.");
      void disablePush();
      return;
    }
    if (typeof Notification === "undefined") {
      setNote("Šis pārlūks nepaziņo. Atver Chrome vai pievieno lapu iPhone sākuma ekrānam.");
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      safeStorage.remove(ALERT_KEY);
      setEnabled(false);
      setNote("Paziņojumi ir bloķēti. Atļauj tos pārlūka iestatījumos.");
      return;
    }
    try {
      if ("serviceWorker" in navigator) await navigator.serviceWorker.register("/sw.js");
    } catch {
      /* page notification still works */
    }
    safeStorage.set(ALERT_KEY, "1");
    unlockSound();
    if (dossier) rememberPairings(pairingKeys(dossier));
    setEnabled(true);
    setNote("Ieslēgts. Kamēr lapa ir atvērta, telefons paziņos par jaunu pretinieku. Lai paziņojumi nāk arī ar aizvērtu lapu (un ar katras kārtas rezultātu), vajag Chrome vai iPhone sākuma ekrāna lietotni.");
    // Without Web Push (or if the server is unreachable) the open-page notification above still works.
    if (await enablePush()) setNote("Ieslēgts. Telefons paziņos par nākamo pretinieku, katras kārtas rezultātu, dienas kopsavilkumu, turnīra dienas rītu un jaunu pieteikumu arī tad, ja lapa ir aizvērta. Ko paziņot, var mainīt sadaļā “Kā darbojas paziņojumi”.");
  }

  return { enabled, note, clearNote: () => setNote(""), toggle, onlyPairings, setOnlyPairings };
}

export function ValtersPending() {
  return (
    <Shell>
      <div className="mx-auto flex min-h-[70vh] max-w-3xl flex-col justify-center px-5 py-16">
        <p className="text-sm font-medium tracking-wide text-pine uppercase">Šaha asistents</p>
        <div className="mt-4 flex items-center gap-4">
          <Rook tone="white" className="size-16 rounded-xl bg-pine p-1" />
          <h1 className="text-4xl text-ink">{DISPLAY_NAME}</h1>
        </div>
      </div>
    </Shell>
  );
}

export function ValtersApp({ initial }: { initial: LoadResult }) {
  const [result, setResult] = useState(initial);
  const [loading, setLoading] = useState(false);

  const refreshQuiet = useCallback(async () => {
    try {
      const next = await getDossier();
      // Data already on screen beats an error answer (an empty store after a reset): keep it, marked old.
      setResult((current) =>
        current.ok && !next.ok ? { ...current, stale: true, warning: `${next.error} Rādu datus no ${formatStamp(current.dossier.fetchedAt)}.` } : next,
      );
    } catch (error) {
      // The browser's own text ("Failed to fetch", "Load failed") is English and says nothing about the data.
      console.warn("Atjaunošana neizdevās", error);
      const reason = typeof navigator !== "undefined" && navigator.onLine === false ? "Nav interneta savienojuma." : "Serveris neatbildēja.";
      setResult((current) =>
        current.ok
          ? { ...current, stale: true, warning: `${reason} Rādu datus no ${formatStamp(current.dossier.fetchedAt)}.` }
          : { ok: false, error: `${reason} Mēģini vēlreiz.` },
      );
    }
  }, []);

  async function refresh() {
    setLoading(true);
    try {
      await refreshQuiet();
    } finally {
      setLoading(false);
    }
  }

  const alerts = usePairingAlerts(result.ok ? result.dossier : null, refreshQuiet);
  useEffect(() => keepOfflineCopy(), []);
  const offline = useOffline();
  useCatchUp(result.ok ? result.dossier : null, refreshQuiet);
  const mainRef = useRef<HTMLElement>(null);
  useReveals(mainRef);
  const [tab, setTab] = usePageTab();
  // Assume the next-game card is on screen at load; its observer corrects this right away.
  const [bannerInView, setBannerInView] = useState(true);
  if (!result.ok) {
    return (
      <Shell>
        <div className="mx-auto max-w-xl px-5 py-20">
          <h1 className="mt-2 text-4xl">{DISPLAY_NAME}</h1>
          <p className="mt-4 text-lg text-muted">{result.error}</p>
          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            className="glass-btn-on mt-6 inline-flex h-11 items-center gap-2 rounded-full px-5 font-medium disabled:opacity-60"
          >
            <RefreshCw className={loading ? "size-4 animate-spin motion-reduce:animate-none" : "size-4"} />
            Mēģināt vēlreiz
          </button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <SideNav tab={tab} onTab={setTab} />
      <div className="pb-28 md:pb-0 md:pl-28">
      <TopBar
        dossier={result.dossier}
        loading={loading}
        onRefresh={refresh}
        alerts={alerts}
        dockFloating={tab === "now"}
        dockHidden={bannerInView}
        stale={offline || result.stale}
      />
      <main ref={mainRef} className="mx-auto max-w-[1400px] px-3 py-4 sm:px-6">
        {alerts.note ? (
          <div className="mb-4 flex items-center gap-2 rounded-2xl bg-surface py-1 pr-1 pl-4 text-sm text-muted">
            <p role="status" className="min-w-0 flex-1 py-2">
              {alerts.note}
            </p>
            <button type="button" onClick={alerts.clearNote} aria-label="Aizvērt" className="grid size-11 shrink-0 place-items-center rounded-full">
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ) : null}
        {offline || result.warning ? (
          <p role="status" className="mb-4 flex items-start gap-2 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-brass">
            <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{offline ? `Nav interneta savienojuma. Rādu datus no ${formatStamp(result.dossier.fetchedAt)}.` : result.warning}</span>
          </p>
        ) : null}
        {result.dossier.partialNote ? (
          <p className="mb-4 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-muted">
            {result.dossier.partialNote}
          </p>
        ) : null}
        {tab === "now" ? (
          <CurrentView
            dossier={result.dossier}
            alerts={alerts}
            onBannerVisible={setBannerInView}
            onOpenNear={() => {
              setTab("near");
              window.scrollTo({ top: 0 });
              // The line that was tapped is about the latest result; on a phone it is under the list.
              window.setTimeout(() => {
                const card = document.getElementById("pedejais");
                if (card && card.getBoundingClientRect().top > window.innerHeight * 0.5) card.scrollIntoView({ block: "start" });
              }, 50);
            }}
            onOpenStats={() => {
              setTab("stats");
              window.scrollTo({ top: 0 });
            }}
          />
        ) : null}
        {tab !== "now" ? (
          // The other sections sit in one wide frosted panel, like the Aktuālais columns.
          <div className="panel">
            {tab === "near" ? <NearView dossier={result.dossier} /> : null}
            {tab === "all" ? <Board dossier={result.dossier} part="tournaments" /> : null}
            {tab === "opponents" ? <Board dossier={result.dossier} part="opponents" /> : null}
            {tab === "stats" ? <StatsView dossier={result.dossier} /> : null}
          </div>
        ) : null}
      </main>
      <footer className="mx-auto max-w-[1400px] px-4 pt-4 pb-4 text-sm text-muted md:pb-10 sm:px-6">
        Turnīra laikā lapa atjaunojas pati. Atjaunots {formatStamp(result.dossier.fetchedAt)}.
        <span className="mt-3 flex items-center gap-2 sm:hidden">
          <ThemeToggle /> Tēma
        </span>
      </footer>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    setHydrated(true);
  }, []);
  return (
    <div data-hydrated={hydrated ? "true" : "false"} className="relative z-0 min-h-screen overflow-x-clip text-ink">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: "url(/bg.jpg)" }}
      />
      <div aria-hidden className="page-veil pointer-events-none fixed inset-0 -z-10" />
      {children}
    </div>
  );
}

/** The phone says it has no connection (the page may then come from the offline copy). */
function useOffline(): boolean {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(navigator.onLine === false);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return offline;
}

/**
 * Data older than the server's own interval means this copy is behind: the page came from the
 * offline copy, sat in a background tab, or arrived while the server was still refreshing.
 * Asks shortly after load, on return to the tab and when the connection comes back. The server may
 * need a minute to read the source, so a few later looks follow until the data is new; then none.
 */
function useCatchUp(dossier: Dossier | null, refreshQuiet: () => Promise<void>) {
  const fetchedAt = dossier?.fetchedAt;
  const watching = dossier ? shouldWatch(dossier) : false;
  useEffect(() => {
    if (!fetchedAt) return;
    const limit = watching ? 2 * 60_000 : 70 * 60_000;
    const check = () => {
      if (document.visibilityState !== "visible" || navigator.onLine === false) return;
      if (Date.now() - Date.parse(fetchedAt) > limit) void refreshQuiet();
    };
    const looks = [3_000, 20_000, 60_000, 120_000].map((ms) => window.setTimeout(check, ms));
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      looks.forEach((id) => window.clearTimeout(id));
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, [fetchedAt, watching, refreshQuiet]);
}

function useNow(stepMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), stepMs);
    return () => window.clearInterval(id);
  }, [stepMs]);
  return now;
}

function TopBar({
  dossier,
  loading,
  onRefresh,
  alerts,
  dockFloating,
  dockHidden,
  stale,
}: {
  dossier: Dossier;
  loading: boolean;
  onRefresh: () => void;
  alerts: AlertState;
  /** On Aktuālais the dock overlays the page and appears only once the next-game card scrolls away. */
  dockFloating: boolean;
  dockHidden: boolean;
  /** The last refresh failed or there is no connection: the age label says so. */
  stale: boolean;
}) {
  const [compact, setCompact] = useState(false);
  const now = useNow();
  useEffect(() => {
    // Hysteresis: shrinking the header moves the page, which must not flip it back.
    const onScroll = () => setCompact((current) => (current ? window.scrollY > 8 : window.scrollY > 64));
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const live = dossier.tournaments.find((tournament) => tournament.nextGame);
  const fresh = freshnessLabel(dossier.fetchedAt, now);
  const stamped = formatStamp(dossier.fetchedAt);
  const dockAway = dockFloating && dockHidden;
  return (
    <header className={"sticky top-0 z-20 backdrop-blur-md transition-colors " + (compact ? "bg-bg/85 shadow-[0_10px_30px_-24px_rgb(30_74_56/0.5)]" : "bg-transparent")}>
      <div className={"mx-auto max-w-[1400px] px-4 sm:px-6 " + (compact ? "py-2" : "pt-4 pb-2")}>
        <div
          className={
            "grid grid-cols-[auto_minmax(0,1fr)_auto] items-stretch gap-x-3 md:grid-cols-[minmax(0,1fr)_auto] " +
            (compact ? "h-10 grid-rows-1" : "h-14 grid-rows-[minmax(0,1fr)_auto]")
          }
        >
          <button
            type="button"
            onClick={() => window.location.assign("/")}
            aria-label="Pārlādēt un atvērt Aktuālo"
            className={
              "inline-flex shrink-0 items-center justify-center self-center rounded-xl bg-pine md:hidden " +
              (compact ? "size-10" : "row-span-2 size-11 sm:size-14")
            }
          >
            <Rook tone="white" className={compact ? "size-8 p-0.5" : "size-10 p-0.5 sm:size-12"} />
          </button>
          <h1
            className={
              // Not leading-none: truncate cuts what is outside the line, and the ņ in the name reaches below it.
              "min-w-0 truncate leading-[1.3] " + (compact ? "self-center text-xl" : "-mt-1 self-start text-2xl sm:text-3xl")
            }
          >
            {DISPLAY_NAME}
          </h1>
          <div className={"flex w-full shrink-0 justify-end gap-2 " + (compact ? "items-center self-center" : "items-start self-start")}>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-busy={loading}
              aria-label={loading ? "Atjauno" : "Atjaunot"}
              className="glass inline-flex h-10 min-w-10 items-center justify-center gap-2 rounded-full px-3 text-sm font-medium text-ink disabled:opacity-60 sm:px-4"
            >
              <RefreshCw className={loading ? "size-4 animate-spin motion-reduce:animate-none" : "size-4"} />
              <span className="hidden sm:inline">{loading ? "Atjauno…" : "Atjaunot"}</span>
            </button>
            <button
              type="button"
              onClick={() => void alerts.toggle()}
              aria-pressed={alerts.enabled}
              aria-label={alerts.enabled ? "Paziņojumi ieslēgti" : "Paziņot telefonā"}
              title={alerts.enabled ? "Paziņojumi ieslēgti" : "Paziņot telefonā"}
              className={"glass inline-flex h-10 min-w-10 items-center justify-center gap-2 rounded-full text-sm font-medium lg:px-4 " + (alerts.enabled ? "text-pine" : "text-ink")}
            >
              {alerts.enabled ? <BellRing className="size-4" aria-hidden /> : <Bell className="size-4" aria-hidden />}
              <span className="hidden lg:inline">{alerts.enabled ? "Paziņojumi ieslēgti" : "Paziņot telefonā"}</span>
            </button>
            {/* On a phone the theme switch is in the footer, so the header has room. */}
            <ThemeToggle className="hidden sm:inline-flex" />
          </div>
          {compact ? null : (
            <>
              <p className="min-w-0 self-end truncate text-[13px] leading-[1.3] text-muted sm:text-sm">
                {/* On a phone the club alone fits; the FIDE ID is on wider screens. */}
                <span className={dossier.player.club ? "hidden sm:inline" : ""}>
                  FIDE {dossier.player.fideId}
                  {dossier.player.club ? " · " : ""}
                </span>
                {dossier.player.club ?? ""}
              </p>
              <p
                className="self-end whitespace-nowrap text-right text-xs leading-none text-muted"
                suppressHydrationWarning
                title={stamped ? `${stale ? "Dati no" : "Atjaunots"} ${stamped}` : undefined}
              >
                {loading ? (
                  "Atjauno…"
                ) : (
                  <>
                    {stale ? <CloudOff className="mr-1 inline size-3.5 align-[-2px]" aria-label="Dati var būt novecojuši" /> : null}
                    <span>{stale ? "Dati " : "Atjaunots "}</span>
                    {fresh}
                  </>
                )}
              </p>
            </>
          )}
        </div>
      </div>
      {live ? (
        <div
          className={
            dockFloating
              ? "absolute inset-x-0 top-full transition-opacity motion-reduce:transition-none " +
                (dockAway ? "pointer-events-none opacity-0" : "opacity-100")
              : ""
          }
          inert={dockAway}
        >
          <LiveDock dossier={dossier} tournament={live} />
        </div>
      ) : null}
    </header>
  );
}

/** Light/dark switch: in the header from sm up, in the footer on a phone. Both copies stay in step. */
function ThemeToggle({ className = "inline-flex" }: { className?: string }) {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const sync = () => setDark(document.documentElement.dataset.theme === "dark");
    sync();
    // Follow the phone's light/dark switch live, unless a theme was picked here.
    const system = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onSystem = (event: MediaQueryListEvent) => {
      const picked = safeStorage.get("valters-theme");
      if (picked === "dark" || picked === "light") return;
      if (event.matches) document.documentElement.dataset.theme = "dark";
      else delete document.documentElement.dataset.theme;
      window.dispatchEvent(new Event("valters-theme"));
    };
    system?.addEventListener("change", onSystem);
    window.addEventListener("valters-theme", sync);
    return () => {
      system?.removeEventListener("change", onSystem);
      window.removeEventListener("valters-theme", sync);
    };
  }, []);
  function toggle() {
    const next = document.documentElement.dataset.theme === "dark" ? "" : "dark";
    if (next) document.documentElement.dataset.theme = "dark";
    else delete document.documentElement.dataset.theme;
    safeStorage.set("valters-theme", next ? "dark" : "light");
    window.dispatchEvent(new Event("valters-theme"));
  }
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={dark}
      aria-label={dark ? "Gaišā tēma" : "Tumšā tēma"}
      className={"glass size-10 shrink-0 items-center justify-center rounded-full " + className}
    >
      {dark ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
    </button>
  );
}

/**
 * The sections: one nav, drawn as a floating bar at the bottom on a phone and as an icon rail on
 * the left from tablet width up (with the rook on top). The labels are visible in both.
 */
function SideNav({ tab, onTab }: { tab: PageTab; onTab: (tab: PageTab) => void }) {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const isField = (target: EventTarget | null) => target instanceof HTMLElement && target.matches("input, textarea, select, [contenteditable]");
    // iOS Safari (above all the home-screen app) can leave fixed bars where the keyboard's top edge
    // was, or where they were before the share sheet, so the bar floats mid-screen and scrolls with
    // the page. A one-pixel scroll there and back makes it place them again.
    let timer = 0;
    const settle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const y = window.scrollY;
        window.scrollTo(window.scrollX, y + 1);
        window.scrollTo(window.scrollX, y);
      }, 250);
    };
    const onIn = (event: FocusEvent) => {
      if (isField(event.target)) setTyping(true);
    };
    const onOut = (event: FocusEvent) => {
      if (!isField(event.target)) return;
      setTyping(false);
      settle();
    };
    const onShow = () => {
      if (document.visibilityState === "visible") settle();
    };
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("pageshow", settle);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("pageshow", settle);
    };
  }, []);
  function pick(id: PageTab) {
    onTab(id);
    window.scrollTo({ top: 0 });
  }
  // While typing on a phone the bar would sit on top of the keyboard: it steps aside.
  return (
    <nav
      aria-label="Sadaļas"
      className={(typing ? "max-md:hidden " : "") + "glass fixed inset-x-3 bottom-3 z-30 flex justify-around gap-1 p-2 md:inset-x-auto md:top-4 md:bottom-4 md:left-4 md:w-20 md:flex-col md:justify-start md:gap-1.5 md:px-1.5 md:py-3"}
    >
      <button
        type="button"
        onClick={() => window.location.assign("/")}
        aria-label="Pārlādēt un atvērt Aktuālo"
        className="hidden size-16 items-center justify-center self-center rounded-[18px] bg-pine md:mb-3 md:inline-flex"
      >
        <Rook tone="white" className="size-11" />
      </button>
      {PAGE_TABS.map((item) => {
        const Icon = item.icon;
        const on = tab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={on ? "page" : undefined}
            onClick={() => pick(item.id)}
            className={
              "grid min-w-0 flex-1 justify-items-center gap-0.5 rounded-2xl px-1 py-1.5 text-xs font-medium md:w-full md:flex-none md:gap-1 md:px-0 md:py-2.5 " +
              (on ? "glass-tab text-ink" : "text-muted")
            }
          >
            <Icon className="size-[22px]" strokeWidth={1.7} aria-hidden />
            {/* Labels stay visible on the rail too: a flag or a clock alone does not say Tuvākie or Aktuālais. */}
            <span className="max-w-full truncate">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function AlertButton({ alerts, onPine = false }: { alerts: AlertState; onPine?: boolean }) {
  const look = onPine
    ? alerts.enabled
      ? "glass-btn-light text-white"
      : "glass-sheen bg-white text-pine"
    : alerts.enabled
      ? "glass-btn-on"
      : "glass-btn";
  return (
    <div className="grid justify-items-start gap-1">
      <button
        type="button"
        onClick={() => void alerts.toggle()}
        aria-pressed={alerts.enabled}
        className={"inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium " + look}
      >
        {alerts.enabled ? <BellRing className="size-4" aria-hidden /> : <Bell className="size-4" aria-hidden />}
        {alerts.enabled ? "Paziņojumi ieslēgti" : "Paziņot telefonā"}
      </button>
    </div>
  );
}

function Overview({ dossier, alerts }: { dossier: Dossier; alerts: AlertState }) {
  // Two copies are on the page (phone and wide layout): each needs its own radio group.
  const group = useId();
  return (
    <section className="flex flex-wrap items-start gap-x-3 gap-y-2">
      <CopySummary dossier={dossier} />
      <details className="w-full">
        <summary className="cursor-pointer py-3 text-sm text-muted">Kā darbojas paziņojumi</summary>
        <p className="mt-1 max-w-xl text-sm text-muted">
          Zvaniņš galvenē ieslēdz paziņojumus. Telefons paziņos, tiklīdz chess-results publicēs nākamo pretinieku, pēc katras kārtas — rezultātu, un
          dienas beigās — kopsavilkumu, arī ja lapa ir aizvērta. Turnīra dienas rītā tas atgādinās, kad un kur sākums, un paziņos arī, kad Valters ir
          pieteikts jaunā turnīrā; šīs divas ziņas naktī nenāk. iPhone vispirms pievieno lapu sākuma ekrānam (Kopīgot → Pievienot sākuma ekrānam) un
          ieslēdz paziņojumus no turienes.
        </p>
        <fieldset className="mt-2 grid max-w-xl gap-1 text-sm">
          <legend className="text-muted">Ko paziņot šajā telefonā</legend>
          <label className="flex min-h-11 items-center gap-3">
            <input type="radio" name={group} className="size-5 accent-pine" checked={!alerts.onlyPairings} onChange={() => alerts.setOnlyPairings(false)} />
            Visu: pretinieku, rezultātus, kopsavilkumu, turnīra rītu un jaunu pieteikumu
          </label>
          <label className="flex min-h-11 items-center gap-3">
            <input type="radio" name={group} className="size-5 accent-pine" checked={alerts.onlyPairings} onChange={() => alerts.setOnlyPairings(true)} />
            Tikai nākamo pretinieku
          </label>
        </fieldset>
      </details>
    </section>
  );
}

/**
 * Aktuālais as three panels: the main column (the goal or today's games, then the next tournament,
 * the latest result and the class/FIDE lines), the calendar and the season. The main column is
 * always first: on a phone above the others, on a laptop (lg) on the left with the season under it
 * and the calendar beside both, from xl as the first and widest of three columns. Panels end where
 * their content ends, so no panel is an empty frosted box.
 */
function CurrentView({
  dossier,
  alerts,
  onBannerVisible,
  onOpenNear,
  onOpenStats,
}: {
  dossier: Dossier;
  alerts: AlertState;
  onBannerVisible: (visible: boolean) => void;
  onOpenNear: () => void;
  onOpenStats: () => void;
}) {
  const live = liveTournaments(dossier);
  // Between tournaments: one line with the latest result, the full card is on Tuvākie.
  const latest = live.length ? null : quietTournaments(dossier).find((t) => t.points != null);
  return (
    <>
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.9fr)]">
      <h2 className="sr-only">Aktuālais</h2>
      <section aria-labelledby="panel-calendar" className="panel order-2 lg:col-start-2 lg:row-span-2 lg:row-start-1 xl:row-span-1">
        <h2 id="panel-calendar" className="panel-title">
          Kalendārs
        </h2>
        <CalendarPanel dossier={dossier} />
      </section>
      <section aria-label={live.length ? "Šodien" : "Valtera ceļš"} className="panel order-1 grid min-w-0 grid-cols-1 content-start gap-4 lg:col-start-1 lg:row-start-1">
        {live.length === 0 ? <Hero dossier={dossier} /> : <h2 className="panel-title mb-0">Šodien</h2>}
        <NextGames dossier={dossier} alerts={alerts} onBannerVisible={onBannerVisible} />
        {/* On a tournament day the results so far belong next to the next game, not on another tab. */}
        {live.map((tournament) => (
          <TournamentCard
            key={tournament.id}
            dossier={dossier}
            tournament={tournament}
            games={tournament.games}
            today={dossier.today}
            startOpen
            featured
          />
        ))}
        {/* The next tournament he is entered in comes first on a phone, right under the goal. */}
        <NextCard dossier={dossier} />
        {/* Between tournaments the bell is the page's most useful switch: say what it does. */}
        {live.length === 0 && !alerts.enabled ? (
          <div className="md:hidden">
            <AlertButton alerts={alerts} />
          </div>
        ) : null}
        {latest ? (
          <button type="button" onClick={onOpenNear} className="card flex w-full min-w-0 items-center gap-3 px-4 py-3 text-left sm:px-5">
            <span className="min-w-0 flex-1">
              {/* One date fits beside the label; two dates get their own line instead of running into the points. */}
              <span className="block text-sm text-muted tabular-nums">
                {latest.startDate === latest.endDate ? (
                  <span className="min-[360px]:whitespace-nowrap">Pēdējais turnīrs · {formatDate(latest.endDate)}</span>
                ) : (
                  <>
                    Pēdējais turnīrs
                    <span className="block">{formatDates(latest.startDate, latest.endDate)}</span>
                  </>
                )}
              </span>
              <span className="line-clamp-2 font-medium">{compactTournamentName(latest.name)}</span>
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <span className="block text-lg font-semibold">
                {formatPoints(latest.points)}
                {latest.roundsScheduled ? <span className="text-sm font-normal text-muted"> no {latest.roundsScheduled}</span> : null}
              </span>
              {placeText(latest) ? (
                <span className="block text-sm text-muted">
                  {placeText(latest)} vieta{latest.fieldSize ? ` no ${latest.fieldSize}` : ""}
                </span>
              ) : null}
            </span>
            <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
          </button>
        ) : null}
        {/* One line each; every tournament and the rules behind them are on Statistika. */}
        {live.length === 0 ? <ProgressLines dossier={dossier} onOpen={onOpenStats} /> : null}
        {/* From xl the main column is the shortest: copy and the notification note close it. */}
        <div className="hidden xl:block">
          <Overview dossier={dossier} alerts={alerts} />
        </div>
      </section>
      <section aria-labelledby="panel-season" className="panel order-3 grid min-w-0 grid-cols-1 content-start gap-4 lg:col-start-1 lg:row-start-2 xl:col-start-3 xl:row-start-1">
        <h2 id="panel-season" className="panel-title mb-0">
          Sezona
        </h2>
        {/* On a phone the season is one line that opens Statistika; the numbers and bars from lg up. */}
        <div className="lg:hidden">
          <SeasonGlance dossier={dossier} onOpen={onOpenStats} />
        </div>
        <div className="hidden min-w-0 lg:block">
          <SeasonNumbers dossier={dossier} />
        </div>
      </section>
    </div>
    {/* Copy and the notification note belong to the whole page, not to the season: under the panels. */}
    <div className="mt-4 px-1 xl:hidden">
      <Overview dossier={dossier} alerts={alerts} />
    </div>
    </>
  );
}

function NextGames({
  dossier,
  alerts,
  onBannerVisible,
}: {
  dossier: Dossier;
  alerts: AlertState;
  onBannerVisible: (visible: boolean) => void;
}) {
  const cards = liveTournaments(dossier);
  // The header dock mirrors the first tournament with a pairing, so only its card reports visibility.
  const docked = dossier.tournaments.find((tournament) => tournament.nextGame)?.id;
  if (cards.length === 0) return null;
  return (
    <div className="grid gap-3">
      {cards.map((tournament) =>
        tournament.nextGame ? (
          <NextGameBanner
            key={tournament.id}
            dossier={dossier}
            tournament={tournament}
            alerts={alerts}
            onVisible={tournament.id === docked ? onBannerVisible : undefined}
          />
        ) : (
          <LiveStatus key={tournament.id} tournament={tournament} alerts={alerts} />
        ),
      )}
    </div>
  );
}

/**
 * Tuvākie: the tournament going on now (all of them, if more than one) and what comes after it.
 * Between tournaments what is ahead comes first, and the latest result beside it (under it on a phone).
 */
function NearView({ dossier }: { dossier: Dossier }) {
  const live = liveTournaments(dossier);
  const card = (tournament: Tournament) => (
    <TournamentCard key={tournament.id} dossier={dossier} tournament={tournament} games={tournament.games} today={dossier.today} startOpen featured />
  );
  if (live.length > 0) {
    return (
      <div className="grid grid-cols-1 gap-4">
        <h2 className="panel-title mb-0">{live.every(isOver) ? "Šodienas turnīrs" : "Notiekošais turnīrs"}</h2>
        <div className={"grid grid-cols-1 items-start gap-4 " + (live.length > 1 ? "xl:grid-cols-2" : "max-w-4xl")}>{live.map(card)}</div>
        <UpcomingList dossier={dossier} title="Nākamie turnīri" />
      </div>
    );
  }
  const latest = quietTournaments(dossier).find((tournament) => tournament.points != null);
  return (
    <div className="grid grid-cols-1 items-start gap-x-4 gap-y-8 xl:grid-cols-2">
      <section className="grid min-w-0 gap-4">
        <h2 className="panel-title mb-0">Tuvākie turnīri</h2>
        <UpcomingList dossier={dossier} />
      </section>
      {latest ? (
        <section id="pedejais" className="grid min-w-0 scroll-mt-20 gap-4">
          <h2 className="panel-title mb-0">Pēdējais turnīrs</h2>
          {card(latest)}
        </section>
      ) : null}
    </div>
  );
}

/** Between tournaments: the nearest upcoming one and the latest with results. */
function quietTournaments(dossier: Dossier): Tournament[] {
  const upcoming = dossier.tournaments
    .filter((tournament) => dayStatus(tournament.endDate, dossier.today, tournament.startDate) === "upcoming")
    .sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0))[0];
  const latest = dossier.tournaments.find(
    (tournament) => tournament !== upcoming && dayStatus(tournament.endDate, dossier.today, tournament.startDate) === "past",
  );
  const shown = [upcoming, latest].filter((tournament): tournament is Tournament => Boolean(tournament));
  return shown.length ? shown : dossier.tournaments.slice(0, 1);
}

function countdownLabel(next: NextGame, now: number): string {
  if (!next.startsOn || !next.startsAt) return "";
  const start = rigaInstant(next.startsOn, next.startsAt);
  if (start == null) return "";
  const minutes = Math.ceil((start - now) / 60_000);
  if (minutes <= 0) return minutes > -300 ? "sākusies" : "";
  if (minutes < 60) return `pēc ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return `pēc ${hours} h${rest ? ` ${rest} min` : ""}`;
  return `pēc ${Math.floor(hours / 24)} d`;
}

function Fact({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-sm text-on-pine">{label}</dt>
      {/* Baseline row: the invisible strut has the largest size, so "16", "Melnie" and "16:30"
          sit on one baseline although their sizes differ. */}
      <dd className="mt-1 flex items-baseline font-display leading-none tabular-nums">
        <span aria-hidden className="invisible w-0 text-6xl">0</span>
        {children}
      </dd>
      {note ? (
        <dd className="mt-1 text-sm font-medium" suppressHydrationWarning>
          {note}
        </dd>
      ) : null}
    </div>
  );
}

function ColorSquare({ color, className = "" }: { color: PieceColor; className?: string }) {
  if (color === "unknown") return null;
  return (
    <span className={`grid size-9 shrink-0 place-items-center rounded-md bg-piece ${className}`}>
      <Rook tone={color === "white" ? "white" : "black"} className="size-8" />
    </span>
  );
}

function NextGameBanner({
  dossier,
  tournament,
  alerts,
  onVisible,
}: {
  dossier: Dossier;
  tournament: Tournament;
  alerts: AlertState;
  onVisible?: (visible: boolean) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const now = useNow();
  useEffect(() => {
    const node = ref.current;
    if (!node || !onVisible || typeof IntersectionObserver === "undefined") return;
    // The sticky header covers the top ~120px, so the card counts as visible only below it.
    const observer = new IntersectionObserver(([entry]) => onVisible(entry.isIntersecting), {
      rootMargin: "-120px 0px 0px 0px",
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      onVisible(false);
    };
  }, [onVisible]);
  const next = tournament.nextGame;
  if (!next) return null;
  const bye = isBye(next.opponent);
  const played = meetings(dossier.tournaments, next.opponent);
  const last = latestMeeting(played);
  const otherDay = next.startsOn && next.startsOn !== dossier.today ? formatDate(next.startsOn).slice(0, 6) : "";
  return (
    <section ref={ref} className="overflow-hidden rounded-[28px] bg-pine text-white">
      <div>
        <div className="px-5 py-5 sm:px-6">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-sm font-medium tracking-wide uppercase">{bye ? "Šī kārta" : "Nākamā partija"}</p>
            <p className="text-sm tabular-nums">{next.round}. kārta</p>
          </div>
          <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-4 sm:gap-x-8">
            {bye ? (
              <Fact label="Šajā kārtā" note={byeNote(next.byePoints)}>
                <span className="text-4xl">{byeName(next.byePoints)}</span>
              </Fact>
            ) : (
              <>
                <Fact label="Galdiņš">
                  <span className="text-6xl">{next.board > 0 ? next.board : "—"}</span>
                </Fact>
                <Fact label="Krāsa">
                  <ColorSquare color={next.color} className="mr-2 self-center" />
                  <span className={next.color === "unknown" ? "text-xl" : "text-2xl sm:text-3xl"}>
                    {next.color === "unknown" ? "vēl nav zināma" : colorName(next.color)}
                  </span>
                </Fact>
              </>
            )}
            {next.startsAt && !bye ? (
              <Fact label="Sākums" note={countdownLabel(next, now)}>
                <span className="text-3xl sm:text-4xl">
                  {otherDay ? <span className="mr-2 text-2xl">{otherDay}</span> : null}
                  {next.startsAt}
                </span>
              </Fact>
            ) : null}
          </dl>
          {bye ? null : <RoundClock day={next.startsOn} time={next.startsAt} />}
          <p className="mt-5 text-xl">
            {bye
              ? byeLine(next.byePoints)
              : `pret ${personName(next.opponent)}${next.opponentTitle ? ` (${next.opponentTitle})` : ""}`}
          </p>
          {bye ? null : (
            <>
              <p className="mt-1 text-sm text-on-pine">
                {historyLine(played)}
                {next.opponentFed ? ` · ${next.opponentFed}` : ""}
                {next.opponentPoints != null ? ` · pretiniekam šajā turnīrā ${pointsText(next.opponentPoints)}` : ""}
              </p>
              {last ? (
                <p className="mt-1 text-sm text-on-pine">
                  Pēdējo reizi {formatDate(last.tournamentDate)}: {resultWord(last.result)},{" "}
                  {colorName(last.color).toLocaleLowerCase("lv")}
                  {last.tournamentName ? ` · ${compactTournamentName(last.tournamentName)}` : ""}
                </p>
              ) : null}
              {next.glance ? <Glance glance={next.glance} /> : null}
              <OppDay next={next} dossier={dossier} meetings={played} />
            </>
          )}
          {placeLine(tournament) ? <p className="mt-1 text-sm text-on-pine">Valters: {placeLine(tournament)}</p> : null}
          <WinProjection tournament={tournament} light />
          <NormLine tournament={tournament} light />
          <GoalLine tournament={tournament} light />
          <Timetable tournament={tournament} now={now} light />
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
            <AlertButton alerts={alerts} onPine />
            <a href={chessResultsHref(next.url)} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center gap-2 text-sm font-medium text-white">
              Izloze chess-results
              <ExternalLink className="size-4" aria-hidden />
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

function LiveStatus({ tournament, alerts }: { tournament: Tournament; alerts: AlertState }) {
  const now = useNow();
  const played = new Set(tournament.games.filter((game) => game.score != null).map((game) => game.round)).size;
  const last = [...tournament.games].sort((a, b) => b.round - a.round)[0];
  const waiting = tournament.awaitingPairing;
  // Without a published round count we cannot claim the tournament is over.
  const finished = tournament.roundsScheduled != null && played >= tournament.roundsScheduled;
  const outlook = waiting ? colourOutlook(tournament) : null;
  return (
    <section className="card px-5 py-4">
      <p className="text-sm font-medium tracking-wide text-pine uppercase">
        {waiting ? "Gaidām izlozi" : !finished ? "Notiek turnīrs" : tournament.provisional ? "Citi vēl spēlē" : "Turnīrs beidzies"}
      </p>
      <p className="mt-2 text-lg">
        {waiting
          ? `Nākamā kārta vēl nav chess-results. ${plural(played, "Nospēlēta", "Nospēlētas")} ${played}${tournament.roundsScheduled ? ` no ${tournament.roundsScheduled}` : ""} kārtām.`
          : finished
            ? `Visas ${tournament.roundsScheduled} kārtas ir nospēlētas. ${tournament.provisional ? "Vieta ir pagaidu: tā var mainīties, kamēr citi galdi pabeidz." : "Nākamajā turnīrā te parādīsies galdiņš un krāsa."}`
            : `${playedRounds(played)}${tournament.roundsScheduled ? ` no ${tournament.roundsScheduled}` : ". Kārtu skaits chess-results nav publicēts"}. Nākamā izloze te parādīsies pati.`}
      </p>
      {last ? (
        <p className="mt-2 text-sm text-muted">
          {isBye(last.opponent)
            ? `Pēdējā: ${last.round}. kārta, ${byeName(last.score).toLocaleLowerCase("lv")}${last.score != null ? ` (${pointsText(last.score)})` : ""}.`
            : `Pēdējā: ${last.round}. kārta${last.board > 0 ? `, ${last.board}. galds` : ""}, ${colorName(last.color).toLocaleLowerCase("lv")}, pret ${personName(last.opponent)}.`}
        </p>
      ) : null}
      {waiting && outlook?.likely ? (
        <p className="mt-1 text-sm">
          Krāsas līdz šim: {outlook.white}× baltie, {outlook.black}× melnie. Nākamajā kārtā, visticamāk,{" "}
          <span className="font-medium">{outlook.likely === "white" ? "baltie" : "melnie"}</span>.
        </p>
      ) : null}
      <div className="mt-2">
        <WinProjection tournament={tournament} />
        <NormLine tournament={tournament} />
        {finished ? null : <GoalLine tournament={tournament} />}
        <Timetable tournament={tournament} now={now} />
      </div>
      {finished && !alerts.enabled ? null : (
        <div className="mt-3">
          <AlertButton alerts={alerts} />
        </div>
      )}
    </section>
  );
}

function playedRounds(count: number): string {
  return plural(count, `Nospēlēta ${count} kārta`, `Nospēlētas ${count} kārtas`);
}

function RoundNote({ dossier, tournament, featured }: { dossier: Dossier; tournament: Tournament; featured: boolean }) {
  const next = tournament.nextGame;
  // On Aktuālais the next-game card already says all of this.
  if (next && featured) return null;
  if (next) {
    const played = meetings(dossier.tournaments, next.opponent);
    const bye = isBye(next.opponent);
    if (bye) return <p className="mb-3 text-sm">{next.round}. kārta: {byeLine(next.byePoints)}</p>;
    return (
      <p className="mb-3 text-sm">
        Nākamā: {next.round}. kārta, {next.board > 0 ? `${next.board}. galds` : "galds vēl nav zināms"},{" "}
        {colorName(next.color).toLocaleLowerCase("lv")} pret {personName(next.opponent)}. {historyLine(played)}.
        {next.startsAt ? ` Sākums ${next.startsAt}.` : ""}
      </p>
    );
  }
  if (tournament.awaitingPairing) {
    return <p className="mb-3 text-sm text-brass">Nākamā izloze vēl nav publicēta. Lapa to pārbauda pati.</p>;
  }
  return null;
}

function StatsView({ dossier }: { dossier: Dossier }) {
  const [year, setYear] = useState("all");
  const [pace, setPace] = useState<PaceFilter>("all");
  const years = useMemo(() => tournamentYears(dossier.tournaments), [dossier.tournaments]);
  const scoped = useMemo(() => {
    const tournaments = filterTournaments(dossier.tournaments, year, pace);
    return scopedDossier(dossier, tournaments);
  }, [dossier, year, pace]);
  const { totals } = scoped;
  const rows = useMemo(() => resultsByTournament(scoped.tournaments), [scoped.tournaments]);
  const ordered = useMemo(() => rows.flatMap((row) => row.games), [rows]);
  const rate = scoreRate(ordered);
  const recent = ordered.filter(isPlayed).slice(-10);
  const recentRate = scoreRate(recent);
  const streaks = streaksOf(ordered);
  const best = bestTournament(scoped.tournaments, scoped.today);
  const unplayed = unplayedCounts(scoped.tournaments);
  const summary = [
    tournamentCountLabel(totals.tournaments),
    `${totals.games} ${plural(totals.games, "partija", "partijas")}`,
    `${totals.wins}–${totals.draws}–${totals.losses}`,
  ].join(" · ");
  const unplayedNote = [
    unplayed.forfeitWins ? `${unplayed.forfeitWins} ${plural(unplayed.forfeitWins, "uzvara", "uzvaras")} bez spēles` : "",
    unplayed.forfeitLosses ? `${unplayed.forfeitLosses} ${plural(unplayed.forfeitLosses, "zaudējums", "zaudējumi")} bez spēles` : "",
    unplayed.byes ? `${unplayed.byes} ${plural(unplayed.byes, "brīva kārta", "brīvas kārtas")}` : "",
  ].filter(Boolean);
  return (
    // minmax(0, 1fr): long nowrap names inside must truncate instead of widening the page.
    <div className="grid grid-cols-1 gap-4">
      <h2 className="sr-only">Statistika</h2>
      {/* While there is only one year, its numbers are the same as the ones below: the card then closes the page. */}
      {years.length > 1 ? <YearCard name={DISPLAY_NAME} dossier={dossier} /> : null}
      <ScopeFilters tournaments={dossier.tournaments} years={years} year={year} pace={pace} onYear={setYear} onPace={setPace} />

      {ordered.length === 0 ? (
        <Empty>Šajā atlasē vēl nav partiju ar rezultātu.</Empty>
      ) : (
        <>
          <PhaseHeadline tournaments={scoped.tournaments} />
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <StatCard label="Punkti no iespējamajiem">
              <p className="mt-1 font-display text-6xl leading-none text-pine tabular-nums">{rate == null ? "—" : `${rate}%`}</p>
              <p className="mt-3 text-sm">{summary}</p>
              <p className="mt-1 text-xs text-muted">Uzvaras–neizšķirti–zaudējumi, tikai nospēlētās partijas.</p>
            </StatCard>
            <StatCard label="Forma">
              <p className="mt-1 font-display text-4xl leading-none text-pine tabular-nums">{recentRate == null ? "—" : `${recentRate}%`}</p>
              <p className="mt-2 text-sm">
                pēdējās {recent.length} partijās{rate != null && recentRate != null ? ` (kopā ${rate}%)` : ""}
              </p>
              <p className="mt-1 text-sm text-muted">
                Garākā uzvaru sērija: {streaks.longestWin}
                {streaks.current && streaks.current.length > 1 ? ` · tagad ${streakLabel(streaks.current)}` : ""}
              </p>
            </StatCard>
            <StatCard label="Labākais rezultāts">
              {best ? (
                <>
                  <p className="mt-1 font-display text-4xl leading-none text-pine tabular-nums">
                    {best.rank}. vieta
                    {best.fieldSize ? <span className="ml-1.5 font-sans text-base font-normal tracking-normal text-muted">no {best.fieldSize}</span> : null}
                  </p>
                  <p className="mt-2 text-sm">{displayTournamentName(best.name)}</p>
                  {best.endDate ? <p className="text-sm text-muted tabular-nums">{formatDates(best.startDate, best.endDate)}</p> : null}
                </>
              ) : (
                <p className="mt-3 text-sm text-muted">Vietas vēl nav publicētas.</p>
              )}
            </StatCard>
          </div>

          <RoundChart tournaments={scoped.tournaments} />
          <ResultStrip rows={rows} />
          <TournamentRows tournaments={scoped.tournaments} today={scoped.today} />
          <div className="grid gap-3 lg:grid-cols-2">
            <ColorCard tournaments={scoped.tournaments} />
            <StrengthCard tournaments={scoped.tournaments} />
            <PhaseCard tournaments={scoped.tournaments} />
            <OpponentsCard opponents={scoped.opponents} />
          </div>
          <ClassSteps tournaments={scoped.tournaments} today={scoped.today} />
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <ClassCard dossier={dossier} />
            <FideCard dossier={dossier} />
          </div>
          <SeriesCard dossier={scoped} />
          {years.length > 1 ? null : <YearCard name={DISPLAY_NAME} dossier={dossier} />}
          {unplayedNote.length ? (
            <p className="text-sm text-muted">Statistikā neieskaitīts: {unplayedNote.join(", ")}. {unplayed.byes + unplayed.forfeitWins + unplayed.forfeitLosses === 1 ? "Turnīra punktos tā ir ieskaitīta." : "Turnīra punktos tās ir ieskaitītas."}</p>
          ) : null}
        </>
      )}
    </div>
  );
}

function StatCard({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="card p-4 sm:px-5">
      <p className="text-sm text-muted">{label}</p>
      {children}
    </div>
  );
}

function streakLabel(current: NonNullable<Streaks["current"]>): string {
  const many = current.length !== 1;
  if (current.result === "win") return `${current.length} ${many ? "uzvaras" : "uzvara"} pēc kārtas`;
  if (current.result === "draw") return `${current.length} ${many ? "neizšķirti" : "neizšķirts"} pēc kārtas`;
  return `${current.length} ${many ? "zaudējumi" : "zaudējums"} pēc kārtas`;
}

/** Best place; ties go to the larger field, then the more recent tournament. */
function bestTournament(tournaments: Tournament[], today: string): Tournament | null {
  const placed = tournaments.filter((tournament) => tournament.rank != null && tournament.rank > 0 && !isRunning(tournament, today));
  placed.sort(
    (a, b) =>
      (a.rank ?? 0) - (b.rank ?? 0) ||
      (b.fieldSize ?? 0) - (a.fieldSize ?? 0) ||
      (a.endDate < b.endDate ? 1 : a.endDate > b.endDate ? -1 : 0),
  );
  return placed[0] ?? null;
}

/** Every result of the season as a square, grouped by tournament; tapping one shows the game. */
function ResultStrip({ rows }: { rows: Array<{ tournament: Tournament; games: Game[] }> }) {
  const [picked, setPicked] = useState<string | null>(null);
  const all = rows.flatMap((row) => row.games);
  const game = all.find((item) => `${item.tournamentId}-${item.round}` === picked) ?? null;
  return (
    <section className="card p-4 sm:px-5">
      <h3 className="text-xl">Visas partijas</h3>
      <p className="mt-1 text-sm text-muted">Vecākā kreisajā pusē. Pieskaries partijai, lai redzētu, pret ko.</p>
      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-2">
        {/* On a phone one line per tournament, a column per round; from sm the lines run on. */}
        {rows.map((row) => (
          <ol key={row.tournament.id} className="flex w-full gap-1 sm:w-auto sm:flex-wrap" aria-label={displayTournamentName(row.tournament.name)}>
            {row.games.map((item) => {
              const id = `${item.tournamentId}-${item.round}`;
              const mark = stripMark(item);
              return (
                <li key={id} className="min-w-0 max-w-11 flex-1 sm:flex-none">
                  <button
                    type="button"
                    onClick={() => setPicked((current) => (current === id ? null : id))}
                    aria-pressed={picked === id}
                    aria-label={`${item.round}. kārta pret ${item.opponent}: ${mark.name}`}
                    className={`grid h-11 w-full place-items-center rounded-lg text-sm sm:w-11 font-medium tabular-nums ${mark.cls} ${picked === id ? "ring-2 ring-ink ring-offset-1" : ""}`}
                  >
                    {mark.label}
                  </button>
                </li>
              );
            })}
          </ol>
        ))}
      </div>
      <p className="mt-3 min-h-5 text-sm" aria-live="polite">
        {game
          ? `${formatDate(game.tournamentDate)} · ${compactTournamentName(game.tournamentName)} · ${game.round}. kārta: ${colorName(game.color).toLocaleLowerCase("lv")} pret ${game.opponent} — ${stripMark(game).name.toLocaleLowerCase("lv")}`
          : ""}
      </p>
    </section>
  );
}

type Mark = { label: string; name: string; cls: string };

/** One look for a result everywhere (round strip, game rows, statistics): colour, sign and name. */
function markOf(result: GameResult, unplayed?: Game["unplayed"], score?: number | null): Mark {
  const outcome: GameResult = result === "unknown" && score != null ? (score >= 1 ? "win" : score > 0 ? "draw" : "loss") : result;
  if (unplayed === "bye") return { label: score != null ? formatPoints(score) : "½", name: "Brīva kārta", cls: "border border-line text-muted" };
  if (unplayed === "forfeit")
    return outcome === "win"
      ? { label: "+", name: "Uzvara bez spēles", cls: "border border-pine text-pine" }
      : { label: "−", name: "Zaudējums bez spēles", cls: "border border-loss text-loss" };
  if (outcome === "win") return { label: "1", name: "Uzvara", cls: "glass-sheen bg-pine text-white" };
  if (outcome === "draw") return { label: "½", name: "Neizšķirts", cls: "glass-sheen bg-bg-deep text-ink" };
  if (outcome === "loss") return { label: "0", name: "Zaudējums", cls: "glass-sheen bg-loss/15 text-loss" };
  return { label: "–", name: "Nav rezultāta", cls: "border border-dashed border-line text-muted" };
}

const stripMark = (game: Game): Mark => markOf(game.result, game.unplayed, game.score);

/** One row per tournament: place among the field as a bar, points out of the maximum. */
function TournamentRows({ tournaments, today }: { tournaments: Tournament[]; today: string }) {
  const rows = tournaments.filter((tournament) => tournament.points != null);
  if (rows.length === 0) return null;
  return (
    <section className="card p-4 sm:px-5">
      <h3 className="text-xl">Turnīri</h3>
      <p className="mt-1 text-sm text-muted">Josla rāda vietu starp visiem dalībniekiem: jo garāka, jo augstāk.</p>
      <ol className="mt-3 grid grid-cols-1 gap-3">
        {rows.map((tournament) => {
          const cap = maxPoints(tournament);
          // Same rule as everywhere: a running tournament is out of the rounds played so far.
          const soFar = roundsSoFar(tournament, today);
          const running = isRunning(tournament, today);
          const share = soFar > 0 && tournament.points != null ? Math.round((tournament.points / soFar) * 100) : null;
          const field = tournament.fieldSize ?? 0;
          const standing = tournament.rank && field > 1 ? 1 - (tournament.rank - 1) / (field - 1) : null;
          const sport = sportClass(tournament);
          const place = placeText(tournament);
          return (
            <li key={tournament.id} className="grid min-w-0 grid-cols-1 gap-1">
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 truncate text-sm font-medium">{displayTournamentName(tournament.name)}</p>
                <p className="shrink-0 text-sm tabular-nums">
                  {formatPoints(tournament.points)}
                  {cap ? `/${cap.value}` : ""}
                  {share != null ? <span className="text-muted"> · {share}%{running ? " līdz šim" : ""}</span> : null}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-bg-deep" aria-hidden>
                  {standing != null ? <div className="h-full rounded-full bg-chart" style={{ width: `${Math.max(4, standing * 100)}%` }} /> : null}
                </div>
                <p className="w-24 shrink-0 text-right text-xs text-muted tabular-nums">
                  {place ? `${place} vieta${field ? ` no ${field}` : ""}${tournament.provisional ? " (pagaidu, citi vēl spēlē)" : ""}` : "vieta nav zināma"}
                </p>
              </div>
              <p className="text-xs text-muted tabular-nums">
                {formatDates(tournament.startDate, tournament.endDate)}
                {sport ? ` · ${sport}` : ""}
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** A labelled win/draw/loss bar with the score rate. */
function TallyRow({ label, tally }: { label: string; tally: Tally }) {
  const rate = rateOf(tally);
  const parts = [
    { value: tally.wins, cls: "bg-chart" },
    { value: tally.draws, cls: "bg-chart-soft" },
    { value: tally.losses, cls: "bg-loss" },
  ];
  return (
    <li>
      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0">{label}</span>
        <span className="shrink-0 tabular-nums">
          {tally.games ? `${tally.wins}–${tally.draws}–${tally.losses}` : "nav partiju"}
          {rate != null ? <span className="text-muted"> · {rate}%</span> : null}
        </span>
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-bg-deep" aria-hidden>
        {tally.games
          ? parts.map((part, index) =>
              part.value ? <div key={index} className={part.cls} style={{ width: `${(part.value / tally.games) * 100}%` }} /> : null,
            )
          : null}
      </div>
    </li>
  );
}

function TallyCard({ title, hint, rows }: { title: string; hint: string; rows: Array<{ label: string; tally: Tally }> }) {
  if (rows.every((row) => row.tally.games === 0)) return null;
  return (
    <section className="card p-4 sm:px-5">
      <h3 className="text-xl">{title}</h3>
      <p className="mt-1 text-sm text-muted">{hint}</p>
      <ul className="mt-3 grid gap-3">
        {rows.map((row) => (
          <TallyRow key={row.label} label={row.label} tally={row.tally} />
        ))}
      </ul>
    </section>
  );
}

function ColorCard({ tournaments }: { tournaments: Tournament[] }) {
  const games = tournaments.flatMap((tournament) => tournament.games);
  return (
    <TallyCard
      title="Pēc krāsas"
      hint="Uzvaras–neizšķirti–zaudējumi un punktu procents ar katru krāsu."
      rows={[
        { label: "Baltie", tally: recordOf(games.filter((game) => game.color === "white")) },
        { label: "Melnie", tally: recordOf(games.filter((game) => game.color === "black")) },
      ]}
    />
  );
}

function StrengthCard({ tournaments }: { tournaments: Tournament[] }) {
  const split = strengthSplit(tournaments);
  return (
    <TallyCard
      title="Pret stiprākiem un vājākiem"
      hint="Pēc pretinieka punktiem tajā pašā turnīrā, salīdzinot ar Valtera punktiem."
      rows={[
        { label: "Ieguva vairāk punktu", tally: split.above },
        { label: "Tikpat punktu", tally: split.equal },
        { label: "Ieguva mazāk punktu", tally: split.below },
      ]}
    />
  );
}

function PhaseCard({ tournaments }: { tournaments: Tournament[] }) {
  const halves = halvesSplit(tournaments);
  const boards = boardSplit(tournaments);
  return (
    <TallyCard
      title="Turnīra gaitā"
      hint="Turnīra pirmā un otrā puse; augšējie galdi ir pirmā ceturtdaļa, kur spēlē līderi."
      rows={[
        { label: "Pirmā puse", tally: halves.first },
        { label: "Otrā puse", tally: halves.second },
        { label: "Augšējie galdi", tally: boards.top },
        { label: "Pārējie galdi", tally: boards.rest },
      ]}
    />
  );
}

function OpponentsCard({ opponents }: { opponents: Opponent[] }) {
  const top = repeatOpponents(opponents)
    .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name, "lv"))
    .slice(0, 3);
  if (top.length === 0) return null;
  return (
    <TallyCard
      title="Biežākie pretinieki"
      hint="Apvienoti pēc vārda un uzvārda."
      rows={top.map((opponent) => ({
        label: `${opponent.name} · ${opponent.games}×`,
        tally: { games: opponent.games, wins: opponent.wins, draws: opponent.draws, losses: opponent.losses, score: opponent.score },
      }))}
    />
  );
}

function ClassSteps({ tournaments, today }: { tournaments: Tournament[]; today: string }) {
  const steps = classProgress(tournaments, today);
  if (steps.length === 0) return null;
  return (
    <section className="card p-4 sm:px-5">
      <h3 className="text-xl">Sporta klases</h3>
      <ol className="mt-3 grid gap-3 border-l-2 border-line pl-4">
        {steps.map((step, index) => (
          <li key={`${step.label}-${step.from}`} className="relative">
            <span
              aria-hidden
              className={"absolute top-1.5 -left-[1.4rem] size-3 rounded-full " + (index === steps.length - 1 ? "bg-chart" : "bg-line")}
            />
            <p className="font-medium">{step.label}</p>
            <p className="text-sm text-muted tabular-nums">
              {formatDates(step.from, step.to)} · {tournamentCountLabel(step.tournaments)} · {formatPoints(step.points)}
              {step.rounds ? `/${step.rounds}` : ""} punkti
              {step.bestRank ? ` · labākā vieta ${step.bestRank}.${step.bestField ? ` no ${step.bestField}` : ""}` : ""}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function matchesQuery(haystack: string, query: string): boolean {
  const words = foldName(query).split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = foldName(haystack);
  return words.every((word) => text.includes(word));
}

function Board({ dossier, part }: { dossier: Dossier; part: "tournaments" | "opponents" }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [year, setYear] = useState("all");
  const [pace, setPace] = useState<PaceFilter>("all");
  const [opponentSort, setOpponentSort] = useState<"games" | "name">("games");
  const needle = query.trim();
  const years = useMemo(() => tournamentYears(dossier.tournaments), [dossier.tournaments]);
  const scoped = useMemo(() => filterTournaments(dossier.tournaments, year, pace), [dossier.tournaments, year, pace]);

  const scopedOpponents = useMemo(
    () => (year === "all" && pace === "all" ? dossier.opponents : scopedDossier(dossier, scoped).opponents),
    [dossier, scoped, year, pace],
  );

  const tournaments = useMemo(() => {
    if (!needle) return scoped.map((tournament) => ({ tournament, games: tournament.games }));
    return scoped.flatMap((tournament) => {
      const about = [tournament.name, tournament.location, tournament.organizer, tournament.timeControl].join(" ");
      if (matchesQuery(about, needle)) return [{ tournament, games: tournament.games }];
      const games = tournament.games.filter((game) =>
        matchesQuery([game.opponent, game.opponentClub, game.opponentFed, game.location].join(" "), needle),
      );
      return games.length > 0 ? [{ tournament, games }] : [];
    });
  }, [scoped, needle]);

  const opponents = useMemo(() => {
    if (!needle) return scopedOpponents;
    return scopedOpponents.filter((opponent) =>
      matchesQuery(
        [
          opponent.name,
          opponent.club,
          opponent.fed,
          opponent.lastTournament,
          opponent.lastLocation,
          ...opponent.meetings.flatMap((game) => [game.tournamentName, game.location, game.opponentClub]),
        ].join(" "),
        needle,
      ),
    );
  }, [scopedOpponents, needle]);

  const repeats = useMemo(() => repeatOpponents(opponents), [opponents]);
  // Opponents met 2+ times are shown once, merged by name (most young players have no FIDE ID).
  const shownOpponents = useMemo(() => {
    const repeatNames = new Set(repeats.map((opponent) => foldName(opponent.name)));
    const once = opponents.filter((opponent) => !repeatNames.has(foldName(opponent.name)));
    return [...repeats, ...once].sort((a, b) =>
      opponentSort === "name"
        ? a.name.localeCompare(b.name, "lv")
        : b.games - a.games || a.name.localeCompare(b.name, "lv"),
    );
  }, [repeats, opponents, opponentSort]);

  return (
    <div className="grid gap-6">
      <div className="grid gap-3">
        <label className="flex h-14 items-center gap-3 rounded-full border border-line bg-white px-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-pine">
          <Search className="size-5 text-muted" aria-hidden />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={part === "tournaments" ? "Meklēt turnīru" : "Meklēt pretinieku vai klubu"}
            aria-label={part === "tournaments" ? "Meklēt turnīru" : "Meklēt pretinieku vai klubu"}
            autoComplete="off"
            enterKeyHint="search"
            className="w-full bg-transparent text-base outline-none placeholder:text-muted"
          />
        </label>
        {part === "tournaments" ? (
          <ScopeFilters tournaments={dossier.tournaments} years={years} year={year} pace={pace} onYear={setYear} onPace={setPace} />
        ) : (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Kārtošana">
            <FilterChip pressed={opponentSort === "games"} onClick={() => setOpponentSort("games")}>
              Pēc partijām
            </FilterChip>
            <FilterChip pressed={opponentSort === "name"} onClick={() => setOpponentSort("name")}>
              Pēc vārda
            </FilterChip>
          </div>
        )}
        {needle ? (
          <p className="px-4 text-sm text-muted">
            {part === "tournaments"
              ? tournamentCountLabel(tournaments.length)
              : `${shownOpponents.length} ${plural(shownOpponents.length, "pretinieks", "pretinieki")}`}
          </p>
        ) : null}
      </div>

      {part === "tournaments" ? (
        <section>
          <SectionTitle title="Turnīri" hint={`${tournaments.length} no ${dossier.tournaments.length}`} />
          {tournaments.length === 0 ? (
            <Empty>Nav turnīru, kas atbilst meklējumam.</Empty>
          ) : (
            <div className="grid gap-3">
              {tournaments.map(({ tournament, games }) => (
                <TournamentCard
                  key={tournament.id}
                  dossier={dossier}
                  tournament={tournament}
                  games={games}
                  today={dossier.today}
                  startOpen={Boolean(needle)}
                />
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
          {shownOpponents.length > 0 ? (
            <section>
              <SectionTitle title="Pretinieki" hint="" />
              <ul className="grid gap-1.5">
                {shownOpponents.map((opponent) => (
                  <li key={opponent.key}>
                    <OpponentRow
                      opponent={opponent}
                      pressed={opponent.key === selected}
                      onSelect={() => setSelected((current) => (current === opponent.key ? null : opponent.key))}
                    />
                    {opponent.key === selected ? <Meetings opponent={opponent} /> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <Empty>{needle ? "Nav pretinieku, kas atbilst meklējumam." : "Vēl nav pretinieku šajos turnīros."}</Empty>
          )}
        </>
      )}
    </div>
  );
}

function SectionTitle({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h2 className="text-2xl">{title}</h2>
      {hint ? <p className="text-sm text-muted">{hint}</p> : null}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-[28px] border border-dashed border-line px-4 py-8 text-center text-muted">{children}</p>;
}

function MetaLine({ tournament }: { tournament: Tournament }) {
  const bits = [tournament.timeControl ? shortTime(tournament.timeControl) : "", tournament.organizer].filter(Boolean);
  if (bits.length === 0) return null;
  return <p className="mb-3 text-sm leading-snug text-muted">{bits.join(" · ")}</p>;
}

function TournamentCard({
  dossier,
  tournament,
  today,
  startOpen,
  games,
  featured = false,
}: {
  dossier: Dossier;
  tournament: Tournament;
  today: string;
  startOpen: boolean;
  games: Game[];
  featured?: boolean;
}) {
  const label = eventLabel(tournament, today);
  const sport = sportClass(tournament);
  // A trophy only for a final place: after round 1 a top place says little.
  const medal = tournament.rank != null && tournament.rank >= 1 && tournament.rank <= 3 && !isRunning(tournament, today);
  const cap = maxPoints(tournament);
  const place = placeText(tournament);
  const [opened, setOpened] = useState(startOpen);
  useEffect(() => {
    setOpened(startOpen);
  }, [startOpen]);
  return (
    <article data-reveal className="@container min-w-0 card">
      <details className="group" open={opened} onToggle={(event) => setOpened(event.currentTarget.open)}>
        <summary
          aria-expanded={opened}
          className="flex cursor-pointer list-none flex-col gap-3 rounded-[28px] px-4 py-4 hover:bg-bg-deep @xl:flex-row @xl:items-center sm:px-5"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
              {label ? (
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusClass(label)}`}>{label}</span>
              ) : null}
              {sport ? (
                <span className="rounded-full bg-bg-deep px-2 py-0.5 text-xs font-medium text-muted">{sport}</span>
              ) : null}
              {medal ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-pine-soft px-2 py-0.5 text-xs font-medium text-pine">
                  <Trophy className="size-3.5" aria-hidden />
                  {tournament.rank}. vieta
                </span>
              ) : null}
              </div>
              <ChevronDown className="ml-auto size-5 shrink-0 text-muted transition-transform group-open:rotate-180 @xl:hidden" aria-hidden />
            </div>
            <h3 className={(featured ? "text-xl @xl:text-2xl" : "text-xl") + (label || sport || medal ? " mt-2" : "")}>
              {displayTournamentName(tournament.name)}
            </h3>
            <p className="mt-1 text-sm text-muted">
              {tournament.endDate ? <span className="tabular-nums">{formatDates(tournament.startDate, tournament.endDate)}</span> : null}
              {tournament.location ? (
                <span className="mt-1 flex items-start gap-1">
                  <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 break-words">{tournament.location}</span>
                </span>
              ) : null}
            </p>
          </div>
          {/* Before round 1 there are no points or place yet: show nothing rather than two dashes. */}
          {tournament.points == null && !place ? null : (
          <dl className={"flex gap-6 tabular-nums @xl:text-right " + (featured ? "text-base" : "text-sm")}>
            <div>
              <dt className="text-muted">Punkti</dt>
              <dd className={featured ? "font-display text-4xl text-pine" : "text-lg font-medium"}>
                {formatPoints(tournament.points)}
                {cap && tournament.points != null ? (
                  <span className="ml-1.5 font-sans text-base font-normal tracking-normal text-muted">
                    no {cap.value}
                    {cap.playedOnly ? " nospēlētām" : ""}
                  </span>
                ) : null}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Vieta{tournament.provisional ? " · pagaidu" : ""}</dt>
              <dd className={featured ? "font-display text-4xl text-pine" : "text-lg font-medium"}>
                {place ? (
                  <>
                    {place}
                    {tournament.fieldSize ? <span className="ml-1.5 font-sans text-base font-normal tracking-normal text-muted">no {tournament.fieldSize}</span> : null}
                  </>
                ) : (
                  "—"
                )}
              </dd>
            </div>
          </dl>
          )}
          <ChevronDown className="hidden size-5 shrink-0 text-muted transition-transform group-open:rotate-180 @xl:block" aria-hidden />
        </summary>
        <div className="border-t border-line px-4 py-3 sm:px-5">
          <MetaLine tournament={tournament} />
          <PlaceShare tournament={tournament} />
          <NormLine tournament={tournament} />
          {tournament.partial ? (
            <p className="text-sm text-brass">Partiju sarakstu šoreiz neizdevās nolasīt.</p>
          ) : (
            <>
              <RoundNote dossier={dossier} tournament={tournament} featured={featured} />
              <RoundLine games={tournament.games} scheduled={tournament.roundsScheduled} nextRound={tournament.nextGame?.round} />
              <GameTable games={games} nextRound={tournament.nextGame?.round} />
            </>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1">
            {tournament.games.some((game) => game.score != null) ? <ShareButton name={DISPLAY_NAME} tournament={tournament} /> : null}
            <a
              href={chessResultsHref(tournament.playerUrl)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-11 items-center gap-2 text-sm font-medium text-pine"
            >
              Atvērt chess-results
              <ExternalLink className="size-4" aria-hidden />
            </a>
          </div>
        </div>
      </details>
    </article>
  );
}

function ColorDot({ color }: { color: PieceColor }) {
  if (color === "unknown") return null;
  return (
    <span
      aria-hidden
      className={
        "inline-block size-2.5 shrink-0 rounded-full ring-1 ring-[#5c6b63] " + (color === "white" ? "bg-[#f7f4ee]" : "bg-[#14241c]")
      }
    />
  );
}

function GameTable({ games, nextRound }: { games: Game[]; nextRound?: number }) {
  if (games.length === 0) return <p className="text-sm text-muted">Partijas vēl nav publicētas.</p>;
  return (
    <ol className="grid max-w-3xl gap-1.5">
      {games.map((game) => {
        const upcoming = game.score == null && game.round === nextRound;
        const bye = game.unplayed === "bye" || isBye(game.opponent);
        // A bye has no opponent, colour or real board: chess-results lists it at the last board.
        const details = bye
          ? ["pretinieka nav"]
          : [colorName(game.color).toLocaleLowerCase("lv"), game.board > 0 ? `${game.board}. galds` : "", game.opponentClub].filter(Boolean);
        return (
          <li
            key={`${game.tournamentId}-${game.round}-${game.opponent}`}
            id={`g-${game.tournamentId}-${game.round}`}
            className={
              "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 py-2.5 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto] " +
              (upcoming ? "bg-pine-soft" : "bg-bg/70")
            }
          >
            <span className="hidden text-sm text-muted tabular-nums sm:block">{game.round}.</span>
            <span className="min-w-0">
              <span className="block truncate font-medium">{bye ? "Brīva kārta" : game.opponent}</span>
              <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted">
                <span className="shrink-0 sm:hidden">{game.round}. kārta ·</span>
                <ColorDot color={game.color} />
                <span className="truncate">{details.join(" · ")}</span>
              </span>
            </span>
            {upcoming ? (
              <span className="rounded-full bg-pine px-3 py-1 text-xs font-medium text-white">Nākamā</span>
            ) : (
              <ResultMark result={game.result} unplayed={game.unplayed} score={game.score} labeled />
            )}
          </li>
        );
      })}
    </ol>
  );
}

function OpponentRow({
  opponent,
  pressed,
  onSelect,
}: {
  opponent: Opponent;
  pressed: boolean;
  onSelect: () => void;
}) {
  // Met only by forfeit: there is no played record to show.
  const percent = opponent.scored ? Math.round((opponent.score / opponent.scored) * 100) : null;
  return (
    <button
      type="button"
      aria-expanded={pressed}
      onClick={onSelect}
      className={
        "card flex min-h-11 w-full items-center gap-3 rounded-[28px]! px-3 py-2 text-left motion-reduce:transition-none " +
        (pressed ? "bg-pine-soft! ring-2 ring-pine/40" : "")
      }
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-bg-deep text-sm font-medium">
        {initials(opponent.name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">
          {opponent.name}
          {opponent.games > 1 ? <span className="text-muted"> · {opponent.games}×</span> : null}
        </span>
        <span className="block truncate text-sm text-muted">{opponent.club || opponent.fed}</span>
      </span>
      <span className="text-right">
        <span className="block font-medium tabular-nums">
          {opponent.scored ? `${opponent.wins}–${opponent.draws}–${opponent.losses}` : "—"}
        </span>
        <span className="block text-sm text-muted tabular-nums">
          {percent == null ? "bez spēles" : `${pointsText(opponent.score)} · ${percent}%`}
        </span>
      </span>
    </button>
  );
}

function Meetings({ opponent }: { opponent: Opponent }) {
  const games = [...opponent.meetings].sort((a, b) => {
    const left = isoDate(a.tournamentDate) || a.tournamentDate;
    const right = isoDate(b.tournamentDate) || b.tournamentDate;
    if (left !== right) return left < right ? 1 : -1;
    return b.round - a.round;
  });
  return (
    <div className="mt-3 card p-4">
      <div className="mb-3 flex items-center gap-2">
        <Trophy className="size-4 text-pine" aria-hidden />
        <h3 className="text-xl">{opponent.name}</h3>
      </div>
      <ul className="grid gap-3">
        {games.length === 0 ? (
          <li className="text-sm text-muted">Par šo pretinieku partiju detaļas nav saglabātas.</li>
        ) : (
          games.map((game) => (
          <li key={`${game.tournamentId}-${game.round}`} className="border-t border-line pt-3 first:border-t-0 first:pt-0">
            <div className="flex items-start justify-between gap-3">
              <PieceMark color={game.color} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{displayTournamentName(game.tournamentName)}</p>
                <p className="mt-1 text-sm text-muted">
                  {formatDate(game.tournamentDate)} · {game.round}. kārta · {colorName(game.color).toLocaleLowerCase("lv")}
                </p>
                {game.location ? (
                  <p className="mt-1 flex items-start gap-1 text-sm text-muted">
                    <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {game.location}
                  </p>
                ) : null}
              </div>
              <ResultMark result={game.result} unplayed={game.unplayed} score={game.score} />
            </div>
          </li>
          ))
        )}
      </ul>
    </div>
  );
}

function PieceMark({ color }: { color: PieceColor }) {
  if (color === "unknown") return <span className="size-11 shrink-0" />;
  const white = color === "white";
  return (
    <span
      className={
        "grid size-11 shrink-0 place-items-center rounded-md " +
        (white ? "bg-pine" : "border border-line bg-piece")
      }
    >
      <Rook tone={white ? "white" : "black"} className="size-10" />
    </span>
  );
}

function ResultMark({
  result,
  labeled = false,
  unplayed,
  score,
}: {
  result: GameResult;
  labeled?: boolean;
  unplayed?: Game["unplayed"];
  score?: number | null;
}) {
  const view = markOf(result, unplayed, score);
  const mark = (
    <span
      title={view.name}
      aria-hidden
      className={`grid size-9 shrink-0 place-items-center rounded-full text-sm font-medium tabular-nums ${view.cls}`}
    >
      {view.label}
    </span>
  );
  if (!labeled) {
    return (
      <span role="img" aria-label={view.name} className="inline-flex">
        {mark}
      </span>
    );
  }
  // The colour carries the result; the word is spelled out where there is room and always for screen readers.
  return (
    <span role="img" className="inline-flex items-center gap-2 sm:w-[8rem]" aria-label={`${view.label}, ${view.name}`}>
      {mark}
      <span className="hidden whitespace-nowrap text-sm text-muted sm:inline">{view.name}</span>
    </span>
  );
}

function liveTournaments(dossier: Dossier): Tournament[] {
  return dossier.tournaments.filter((tournament) => {
    // Multi-day tournaments are "live" on the days between rounds too, not "upcoming".
    const status = dayStatus(tournament.endDate, dossier.today, tournament.startDate);
    return status === "today" || status === "live" || tournament.nextGame || tournament.awaitingPairing;
  });
}

function colorName(color: PieceColor): string {
  const word = colorWord(color);
  return word.charAt(0).toLocaleUpperCase("lv") + word.slice(1);
}

function shortTime(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  const minutes = text.match(/(\d+)\s*(?:min|minūt)/i);
  const seconds = text.match(/\+\s*(\d+)/);
  if (!minutes) return text;
  const clock = seconds ? `${minutes[1]}+${seconds[1]}` : `${minutes[1]} min`;
  const kind = paceOf(text);
  const pace = kind === "blitz" ? "Blics" : kind === "rapid" ? "Rapids" : "";
  return pace ? `${pace} · ${clock}` : clock;
}

function historyLine(games: Game[]): string {
  if (games.length === 0) return "Pirmo reizi";
  const wins = games.filter((game) => game.result === "win").length;
  const draws = games.filter((game) => game.result === "draw").length;
  const losses = games.filter((game) => game.result === "loss").length;
  const times = `${games.length} ${plural(games.length, "reizi", "reizes")}`;
  return `Jau ${times} · ${wins}–${draws}–${losses}`;
}

function latestMeeting(games: Game[]): Game | null {
  return (
    [...games].sort((a, b) =>
      a.tournamentDate < b.tournamentDate ? 1 : a.tournamentDate > b.tournamentDate ? -1 : b.round - a.round,
    )[0] ?? null
  );
}

function tournamentCountLabel(count: number): string {
  return plural(count, `${count} turnīrs`, `${count} turnīri`);
}

function Glance({ glance }: { glance: OpponentGlance }) {
  return (
    <div className="mt-3 rounded-xl bg-white/10 px-3 py-3 text-sm">
      <p>
        FIDE {glance.fideId} · {tournamentCountLabel(glance.tournaments)}
        {glance.bestRank ? ` · labākā vieta ${glance.bestRank}.` : ""}
      </p>
      {glance.recent.length > 0 ? (
        <ul className="mt-2 grid gap-1 text-on-pine">
          {glance.recent.map((row) => (
            <li key={`${row.endDate}-${row.name}`}>
              {row.endDate ? `${formatDate(row.endDate)} · ` : ""}
              {row.name}
              {row.rank ? ` · ${row.rank}. vieta` : ""}
              {row.fieldSize ? ` no ${row.fieldSize}` : ""}
              {row.rounds ? ` · ${row.rounds} kārtas` : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Year and pace filters, the same on Statistika and Turnīri. */
function ScopeFilters({ tournaments, years, year, pace, onYear, onPace }: { tournaments: Tournament[]; years: string[]; year: string; pace: PaceFilter; onYear: (year: string) => void; onPace: (pace: PaceFilter) => void }) {
  // A filter with one choice is only noise: years from the second year on, pace when both kinds exist.
  const byYear = years.length > 1;
  const byPace = (["rapid", "other"] as const).every((value) => filterTournaments(tournaments, "all", value).length > 0);
  if (!byYear && !byPace) return null;
  return (
    <div className="flex flex-wrap gap-x-10 gap-y-3">
      {byYear ? (
      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-medium">Gads</legend>
        <div className="flex flex-wrap gap-2">
          <FilterChip pressed={year === "all"} onClick={() => onYear("all")}>
            Visi
          </FilterChip>
          {years.map((item) => (
            <FilterChip key={item} pressed={year === item} onClick={() => onYear(item)}>
              {item}
            </FilterChip>
          ))}
        </div>
      </fieldset>
      ) : null}
      {byPace ? (
      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-medium">Temps</legend>
        <div className="flex flex-wrap gap-2">
          {(["all", "rapid", "other"] as const).map((value) => (
            <FilterChip key={value} pressed={pace === value} onClick={() => onPace(value)}>
              {value === "all" ? "Visi" : value === "rapid" ? "Rapids" : "Citi"}
            </FilterChip>
          ))}
        </div>
      </fieldset>
      ) : null}
    </div>
  );
}

function FilterChip({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={
        "h-11 rounded-full px-4 text-sm font-medium " +
        (pressed ? "glass-btn-on" : "glass-btn")
      }
    >
      {children}
    </button>
  );
}

function initials(name: string): string {
  const [surname, given] = name.split(",").map((part) => part.trim());
  const first = surname?.[0] ?? "";
  const second = given?.split(/\s+/)[0]?.[0] ?? "";
  return `${first}${second}`.toLocaleUpperCase("lv") || "?";
}

function placeLine(tournament: Tournament): string {
  const bits: string[] = [];
  const place = placeText(tournament);
  if (place) bits.push(`${place} vieta${tournament.fieldSize ? ` no ${tournament.fieldSize}` : ""}${tournament.provisional ? " (pagaidu)" : ""}`);
  if (tournament.points != null) bits.push(pointsText(tournament.points));
  if (!bits.length && tournament.location) bits.push(tournament.location);
  return bits.join(" · ");
}

function MiniBoard({ color, className = "size-16" }: { color: PieceColor; className?: string }) {
  if (color === "unknown") return <span className={className} />;
  const white = color === "white";
  const squares = [false, true, true, false];
  return (
    <span className={`grid grid-cols-2 overflow-hidden rounded-md border border-line ${className}`}>
      {squares.map((light, index) => {
        const show = (white && !light && index === 0) || (!white && light && index === 1);
        return (
          <span key={index} className={`grid place-items-center ${light ? "bg-piece" : "bg-[#1e4a38]"}`}>
            {show ? <Rook tone={white ? "white" : "black"} className="size-3/5" /> : null}
          </span>
        );
      })}
    </span>
  );
}

/** One box per round of the tournament: results so far, the next round marked, the rest outlined. */
function RoundLine({ games, scheduled, nextRound }: { games: Game[]; scheduled: number | null; nextRound?: number }) {
  const byRound = new Map(games.map((game) => [game.round, game]));
  const lastRound = Math.max(scheduled ?? 0, ...games.map((game) => game.round));
  if (lastRound < 1 || games.length === 0) return null;
  const rounds = Array.from({ length: lastRound }, (_, index) => index + 1);
  return (
    <div className="mb-3">
      <p className="mb-2 text-sm text-muted">Partiju rezultāti</p>
      <ol className="flex max-w-full gap-1 pb-1 sm:gap-1.5">
        {rounds.map((round) => {
          const game = byRound.get(round);
          const score = game?.score ?? null;
          const shown = game && score != null ? markOf(game.result, game.unplayed, score) : null;
          const mark = shown?.label ?? "";
          const tone = shown
            ? shown.cls
            : round === nextRound
              ? "glass-btn border-2 border-pine text-pine"
              : "border border-dashed border-line text-muted";
          const title = game ? `${round}. kārta: ${game.opponent}` : `${round}. kārta`;
          return (
            <li key={round} className="min-w-0 flex-1 sm:flex-none">
              <button
                type="button"
                disabled={!game}
                onClick={() => game && flashTo(`g-${game.tournamentId}-${round}`)}
                className={`grid h-12 w-full max-w-11 sm:w-11 grid-rows-2 place-items-center rounded-lg text-center tabular-nums transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] enabled:active:scale-90 ${tone}`}
                title={title}
              >
              {/* aria-label on a plain list item is not read out reliably; spell it out instead. */}
              <span className="sr-only">{`${title}${mark ? `, ${mark}` : round === nextRound ? ", nākamā" : ", vēl nav spēlēta"}`}</span>
              <span aria-hidden className="text-xs leading-none">{round}</span>
              <span aria-hidden className="text-sm leading-none font-medium">{mark || (round === nextRound ? "•" : "")}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function summaryText(dossier: Dossier): string {
  // The one going on (also on day 1 of a longer one), else today's, else the latest with points.
  const tournament =
    dossier.tournaments.find((item) => item.nextGame || item.awaitingPairing) ??
    liveTournaments(dossier)[0] ??
    dossier.tournaments.find((item) => item.points != null) ??
    dossier.tournaments[0];
  if (!tournament) return "Nav turnīru.";
  const played = tournament.games.filter((game) => game.score != null).length;
  const when = liveTournaments(dossier).includes(tournament) ? " šodien" : ` ${formatDates(tournament.startDate, tournament.endDate)}`;
  const place = placeText(tournament);
  const lines = [
    `${DISPLAY_NAME}${when}: ${pointsText(tournament.points)}${played ? ` no ${played} ${plural(played, "partijas", "partijām")}` : ""}.`,
  ];
  if (place) lines.push(`${place} vieta${tournament.fieldSize ? ` no ${tournament.fieldSize}` : ""}${tournament.provisional ? " (pagaidu, citi vēl spēlē)" : ""}.`);
  const next = tournament.nextGame;
  if (next) {
    const played = meetings(dossier.tournaments, next.opponent);
    if (isBye(next.opponent)) {
      const note = byeNote(next.byePoints);
      lines.push(`${next.round}. kārta: ${byeName(next.byePoints).toLocaleLowerCase("lv")}${note ? `, ${note}` : ""}.`);
    } else {
      lines.push(
        `Nākamā: ${next.round}. kārta, ${next.board > 0 ? `${next.board}. galds, ` : ""}${colorName(next.color).toLocaleLowerCase("lv")} pret ${personName(next.opponent)}. ${historyLine(played)}.`,
      );
      if (next.startsAt) lines.push(`Sākums ${next.startsAt}.`);
    }
  }
  return lines.join(" ");
}

function CopySummary({ dossier, compact = false }: { dossier: Dossier; compact?: boolean }) {
  const [done, setDone] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(summaryText(dossier));
      setDone("Nokopēts");
    } catch {
      setDone("Neizdevās nokopēt");
    }
    window.setTimeout(() => setDone(""), 1600);
  }
  return (
    <button
      type="button"
      aria-label={done || "Kopēt kopsavilkumu"}
      onClick={() => void copy()}
      className={
        compact
          ? "glass-btn-light inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full px-3 text-sm font-medium"
          : "glass-btn inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium"
      }
    >
      <Copy className="size-4" aria-hidden />
      {/* In the dock on a phone only the icon: the board, colour and start time need the width. */}
      <span aria-live="polite" className={compact && !done ? "hidden sm:inline" : ""}>{done || (compact ? "Kopsavilkums" : "Kopēt kopsavilkumu")}</span>
    </button>
  );
}

function LiveDock({ dossier, tournament }: { dossier: Dossier; tournament: Tournament }) {
  const next = tournament.nextGame;
  if (!next) return null;
  const bye = isBye(next.opponent);
  return (
    <div className="mx-auto max-w-[1400px] px-3 pb-2 sm:px-6">
      <div className="glass-pine flex items-center gap-3 rounded-2xl px-3 py-2 text-white sm:px-4">
        {bye ? null : <MiniBoard color={next.color} className="size-12 shrink-0" />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">
            {bye
              ? `${next.round}. kārta`
              : `${next.round}. kārta · ${next.board > 0 ? `${next.board}. galds` : "galds nav zināms"} · ${colorName(next.color).toLocaleLowerCase("lv")}${next.startsAt ? ` · ${next.startsAt}` : ""}`}
          </p>
          <p className="truncate">
            {bye ? [byeName(next.byePoints), byeNote(next.byePoints)].filter(Boolean).join(" · ") : `pret ${personName(next.opponent)}`}
          </p>
          <p className="truncate text-sm text-on-pine">
            {bye ? placeLine(tournament) : `${historyLine(meetings(dossier.tournaments, next.opponent))} · ${placeLine(tournament)}`}
          </p>
        </div>
        <CopySummary dossier={dossier} compact />
      </div>
    </div>
  );
}
