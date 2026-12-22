import type {
  DayStatus,
  Dossier,
  Game,
  GameResult,
  Opponent,
  PieceColor,
  NextGame,
  Placing,
  ScheduleRow,
  Upcoming,
  Tournament,
} from "./types";
import { PLAYER } from "./config";
import { chessResultsHref } from "./source-url";

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  frac12: "½",
  frac14: "¼",
  ndash: "–",
  mdash: "—",
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, (all, body: string) => {
    if (body[0] === "#") {
      const hex = body[1] === "x" || body[1] === "X";
      const code = hex ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      if (!Number.isFinite(code)) return all;
      try {
        return String.fromCodePoint(code);
      } catch {
        return all;
      }
    }
    return NAMED[body] ?? all;
  });
}

export function cleanText(value: string): string {
  return decodeEntities(value.replace(/<[^>]+>/g, " "))
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/[\u{2654}-\u{265F}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parsePoints(raw: string): number | null {
  const text = raw.trim().replace(/\s/g, "");
  if (!text || text === "-" || text === "–") return null;
  const half = text.match(/^(\d*)(½|1\/2)$/);
  if (half) return (half[1] ? Number(half[1]) : 0) + 0.5;
  const numeric = Number(text.replace(",", "."));
  return Number.isFinite(numeric) ? numeric : null;
}

function positiveRating(raw: string): number | null {
  const value = parsePoints(raw);
  return value != null && value > 0 ? value : null;
}

export function parseResult(raw: string): { result: GameResult; score: number | null } {
  const text = raw.replace(/\s/g, "").replace(",", ".");
  if (text === "1" || text === "1.0" || text === "+" || text === "1-0") {
    return { result: "win", score: 1 };
  }
  if (text === "0" || text === "0.0" || text === "-" || text === "0-1") {
    return { result: "loss", score: 0 };
  }
  if (text === "½" || text === "1/2" || text === "0.5" || text === "=" || text === "½-½") {
    return { result: "draw", score: 0.5 };
  }
  // Bye rows have no colour, so the result cell reads "- 1" (also "- ½", "- 0"): the points are
  // entered as soon as the round is paired.
  const bye = text.match(/^[-+](1|½|1\/2|0\.5|0)$/);
  if (bye) {
    const score = bye[1] === "1" ? 1 : bye[1] === "0" ? 0 : 0.5;
    return { result: score === 1 ? "win" : score === 0 ? "loss" : "draw", score };
  }
  return { result: "unknown", score: null };
}

/** Points with the Latvian word: "1 punkts", "21 punkts", "2 punkti", "½ punkta", "2½ punkta". */
export function pointsText(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const shown = formatPoints(value);
  const whole = Math.floor(value + 1e-9);
  if (Math.abs(value - whole - 0.5) < 0.01) return `${shown} punkta`;
  return `${shown} ${plural(whole, "punkts", "punkti")}`;
}

export function formatPoints(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const whole = Math.floor(value + 1e-9);
  const fraction = value - whole;
  if (Math.abs(fraction) < 0.01) return String(whole);
  if (Math.abs(fraction - 0.5) < 0.01) return whole === 0 ? "½" : `${whole}½`;
  return value.toFixed(1).replace(".", ",");
}

// Dates as organisers type them into names: "19.12.2026.", "(24.01.)", "02.-03.01.27", "09-10.01.2027.",
// "12.01- 09.02.2027.", "29.11" at the end. (No lookbehind: older iPhones cannot read it.)
const DAY = "(?:0?[1-9]|[12]\\d|3[01])";
const YEAR = "(?:20\\d{2}|\\d{2})";
const ONE_DATE = `${DAY}\\.\\s?(?:(?:0?[1-9]|1[0-2])\\.(?:\\s?${YEAR}(?!\\d)\\.?)?|(?:0[1-9]|1[0-2])(?=\\s*(?:[),]|$)))`;
const NAME_DATE = new RegExp(`(^|[^\\d.])(?:${DAY}(?:\\.\\s?(?:0?[1-9]|1[0-2]))?(?:\\.\\s?${YEAR})?\\.?\\s?[-–]\\s?)?${ONE_DATE}`, "g");

/** A tournament's name without its date: every place that shows a name shows the date itself. */
export function displayTournamentName(name: string): string {
  const cut = name
    .replace(NAME_DATE, "$1 ")
    .replace(/\(\s*[,;]?\s*/g, "(")
    .replace(/\s*[,;]?\s*\)/g, ")")
    .replace(/\(\)/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.:;])/g, "$1")
    .replace(/\.{2,}/g, ".")
    .replace(/^[\s,;·–-]+|[\s,;·–-]+$/g, "");
  return cut || name;
}

/** The same without quotation marks, for lists and messages. */
export function shortTournamentName(name: string): string {
  return displayTournamentName(name.replace(/[“”„"]/g, ""));
}

const CLASS_AT_END = /[\s,–-]*\(?\s*(?:i{1,3}|iv|[1-4]\s*\.)\s*(?:sporta|sp\s*\.?)\s*(?:klas(?:es|ēm|ei|e)|kl\s*\.?)\s*\)?\s*$/i;

/**
 * A name for one line on a phone: the class ("3.sp. kl. klasif. turnīrs", "III sporta klasēm") goes,
 * the part that tells a series apart ("IV posms") stays. Separators become " · ".
 */
export function compactTournamentName(name: string): string {
  const short = shortTournamentName(name);
  const open = short.replace(CLASS_AT_END, "");
  const compact = (/(?:^|\s)(?:un|vai|līdz|no)$/i.test(open) ? short : open)
    .replace(/\s*[-–]?\s*\d\s*\.?\s*sp(?:orta)?\.?\s*kl(?:ases|\.)?\s*(?:klasif(?:ikācijas|\.)?\s*)?turnīrs\s*[-–]?\s*/i, " · ")
    .replace(/(\S)-\s+/g, "$1 · ")
    .replace(/\s+-\s+/g, " · ")
    .replace(/(?:\s*·\s*){2,}/g, " · ")
    .replace(/^\s*·\s*|\s*·\s*$/g, "")
    .trim();
  return compact || short;
}

export function formatDate(value: string): string {
  const match = value.match(/^(\d{4})[./-](\d{2})[./-](\d{2})/);
  if (!match) return value || "—";
  return `${match[3]}.${match[2]}.${match[1]}`;
}

/** A tournament's days: "24.10.2026", "06.02.–07.02.2027", "30.12.2026–03.01.2027". */
export function formatDates(start: string, end: string): string {
  if (!start || !end || start === end) return formatDate(end || start);
  const first = formatDate(start);
  return `${start.slice(0, 4) === end.slice(0, 4) ? first.slice(0, 6) : first}–${formatDate(end)}`;
}

export function isoDate(value: string): string {
  const slash = value.match(/^(\d{4})\/(\d{2})\/(\d{2})/);
  if (slash) return `${slash[1]}-${slash[2]}-${slash[3]}`;
  const dots = value.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  if (dots) return `${dots[3]}-${dots[2]}-${dots[1]}`;
  return "";
}

export function dayStatus(endDate: string, today: string, startDate = endDate): DayStatus {
  if (!endDate || !today) return "unknown";
  if (startDate && startDate <= today && endDate >= today) return startDate === endDate ? "today" : "live";
  return endDate > today ? "upcoming" : "past";
}

export function formatStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("lv-LV", {
    timeZone: "Europe/Riga",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function rigaToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Riga",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Night in Riga, 23:00–07:00: nothing is paired or played then. */
export function isNight(at: number): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Riga", hour: "2-digit", hourCycle: "h23" }).format(new Date(at)));
  return hour >= 23 || hour < 7;
}

export function pageTitle(html: string): string {
  const raw = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  return cleanText(raw).replace(/^Chess-Results(?: Server Chess-results\.com)?\s*-\s*/i, "");
}

function splitCells(rowHtml: string): string[] {
  const cells: string[] = [];
  let index = 0;
  while (index < rowHtml.length) {
    const open = rowHtml.indexOf("<td", index);
    if (open < 0) break;
    const openEnd = rowHtml.indexOf(">", open);
    if (openEnd < 0) break;
    let depth = 1;
    let cursor = openEnd + 1;
    while (cursor < rowHtml.length && depth > 0) {
      const nextOpen = rowHtml.indexOf("<td", cursor);
      const nextClose = rowHtml.indexOf("</td>", cursor);
      if (nextClose < 0) return cells;
      if (nextOpen >= 0 && nextOpen < nextClose) {
        depth += 1;
        const after = rowHtml.indexOf(">", nextOpen);
        cursor = (after < 0 ? nextOpen : after) + 1;
      } else {
        depth -= 1;
        if (depth === 0) {
          cells.push(rowHtml.slice(openEnd + 1, nextClose));
          index = nextClose + 5;
          break;
        }
        cursor = nextClose + 5;
      }
    }
    if (depth !== 0) break;
  }
  return cells;
}

function cellText(inner: string): string {
  return cleanText(inner);
}

function hrefOf(inner: string): string {
  const match = inner.match(/href="([^"]+)"/i);
  return match ? decodeEntities(match[1]) : "";
}

function tournamentId(href: string): string {
  return href.match(/tnr(\d+)/i)?.[1] ?? "";
}

/** Whole `<tr>` blocks (nested rows included) whose opening tag matches `opener`. */
function rowsMatching(html: string, opener: RegExp): string[] {
  const rows: string[] = [];
  for (const match of html.matchAll(opener)) {
    const start = match.index ?? 0;
    let cursor = start + match[0].length;
    let depth = 1;
    while (cursor < html.length && depth > 0) {
      const nextOpen = html.indexOf("<tr", cursor);
      const nextClose = html.indexOf("</tr>", cursor);
      if (nextClose < 0) break;
      if (nextOpen >= 0 && nextOpen < nextClose) {
        depth += 1;
        cursor = nextOpen + 3;
      } else {
        depth -= 1;
        cursor = nextClose + 5;
        if (depth === 0) rows.push(html.slice(start, cursor));
      }
    }
  }
  return rows;
}

function extractRows(html: string, classPrefix: "CRg" | "CRng"): string[] {
  return rowsMatching(html, new RegExp(`<tr\\b[^>]*class=["'][^"']*\\b${classPrefix}[12]\\b[^"']*["'][^>]*>`, "gi"));
}

/** Ranking tables: stricter than extractRows, the class must be the row's only attribute. */
function rankingRows(html: string): string[] {
  // Real pages use "CRg1 LAT"-style rows; older layouts "CRng1". The header row is "CRg1b".
  return rowsMatching(html, /<tr class="CRn?g[12](?:\s[^"]*)?"\s*>/gi);
}

/** Start number from a cell's links; hrefs in raw HTML are entity-encoded ("&amp;snr=11"). */
function snrIn(html: string | undefined): string | undefined {
  return html ? decodeEntities(html).match(/[?&]snr=(\d+)/i)?.[1] : undefined;
}

/**
 * Column titles of a table's header row, in cell order. Pages mark it "CRg1b" or "CRng1b"
 * (2026-12: Tukums, Aizkraukle); with `needs`, the first header that has all those titles.
 */
function headerTitles(html: string, needs: string[] = []): string[] {
  for (const match of html.matchAll(/<tr class="CRn?g1b"[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const titles = [...match[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((cell) => cleanText(cell[1]));
    if (needs.every((title) => titles.includes(title))) return titles;
  }
  return [];
}

function federationIn(html: string | undefined): string {
  return html?.match(/tn_([A-Z]{3})/)?.[1] ?? "";
}

export type SearchHit = {
  id: string;
  snr: string;
  name: string;
  fideId: string;
  club: string;
  fed: string;
  tournamentName: string;
  endDate: string;
  rank: number | null;
  rounds: number | null;
  fieldSize: number | null;
  playerHref: string;
  tournamentHref: string;
};

export function parseSearchResults(html: string): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const row of extractRows(html, "CRg")) {
    const cells = splitCells(row);
    if (cells.length < 8) continue;
    const playerHref = hrefOf(cells[0]);
    const id = tournamentId(playerHref);
    if (!id) continue;
    hits.push({
      id,
      snr: playerHref.match(/[?&]snr=(\d+)/i)?.[1] ?? "",
      name: cellText(cells[0]),
      fideId: cellText(cells[2]),
      club: cellText(cells[3]),
      fed: cellText(cells[4]),
      tournamentName: cellText(cells[5]),
      endDate: isoDate(cellText(cells[6])),
      rank: parsePoints(cellText(cells[7])),
      rounds: parsePoints(cellText(cells[8] ?? "")),
      fieldSize: parsePoints(cellText(cells[9] ?? "")),
      playerHref,
      tournamentHref: hrefOf(cells[5]),
    });
  }
  return hits;
}

export type CardParse = {
  name: string;
  tournamentName: string;
  fideId: string;
  points: number | null;
  rank: number | null;
  rating: number | null;
  birthYear: string;
  games: Array<Omit<Game, "tournamentId" | "tournamentName" | "tournamentDate" | "location">>;
};

type CardLayout = { round: number; board: number; title: number; name: number; rating: number; fed: number; club: number; points: number; result: number };

/**
 * Game-table columns from the header ("Rd. Bo. SNo · Name Rtg FED Club/City Pts. Res.").
 * Round-robin cards have no "Bo." column, some cards no club. Null when there is no header.
 */
function cardLayout(html: string): CardLayout | null {
  const titles = headerTitles(html, ["Name", "Res."]);
  if (!titles.length) return null;
  const name = titles.indexOf("Name");
  return {
    round: Math.max(0, titles.indexOf("Rd.")),
    board: titles.indexOf("Bo."),
    title: name - 1,
    name,
    rating: titles.indexOf("Rtg"),
    fed: titles.indexOf("FED"),
    club: titles.indexOf("Club/City"),
    points: titles.indexOf("Pts."),
    result: titles.indexOf("Res."),
  };
}

/** The older fixed layout, decided by the cell count (10+ cells: with a club column). */
function legacyCardLayout(cells: number): CardLayout {
  const withClub = cells >= 10;
  return { round: 0, board: 1, title: 3, name: 4, rating: 5, fed: 6, club: withClub ? 7 : -1, points: withClub ? 8 : 7, result: withClub ? 9 : 8 };
}

export function parsePlayerCard(html: string): CardParse {
  const info = new Map<string, string>();
  const infoRe =
    /<tr>\s*<td class="CR">\s*([^<]+?)\s*<\/td>\s*<td class="CR">\s*([^<]*)\s*<\/td>\s*<\/tr>/gi;
  for (const match of html.matchAll(infoRe)) {
    info.set(cleanText(match[1]).toLowerCase(), cleanText(match[2]));
  }
  const games: CardParse["games"] = [];
  const gameRows = extractRows(html, "CRng");
  const rows = gameRows.length > 0 ? gameRows : extractRows(html, "CRg");
  const header = cardLayout(html);
  for (const row of rows) {
    const cells = splitCells(row);
    const at = header ?? legacyCardLayout(cells.length);
    if (cells.length <= Math.max(at.name, at.result) || (!header && cells.length < 9)) continue;
    const cell = (index: number) => (index >= 0 ? cells[index] ?? "" : "");
    const opponent = cellText(cell(at.name));
    if (!opponent || opponent === "Name") continue;
    const resultCell = cell(at.result);
    const colorClass = resultCell.match(/class="(Farbe[^"]*)"/i)?.[1] ?? "";
    const color: PieceColor = /Farbew/i.test(colorClass) ? "white" : colorClass ? "black" : "unknown";
    const resultRaw = cellText(resultCell);
    const parsed = parseResult(resultRaw);
    const rating = parsePoints(cellText(cell(at.rating)));
    games.push({
      round: parsePoints(cellText(cell(at.round))) ?? 0,
      board: parsePoints(cellText(cell(at.board))) ?? 0,
      opponent,
      opponentFideId: cell(at.name).match(/(?:fideid|fide_id|id)=(\d{5,})/i)?.[1],
      opponentSnr: snrIn(cell(at.name)),
      opponentTitle: cellText(cell(at.title)),
      opponentRating: rating && rating > 0 ? rating : null,
      opponentFed: cellText(cell(at.fed)),
      opponentClub: cellText(cell(at.club)),
      opponentPoints: parsePoints(cellText(cell(at.points))),
      result: parsed.result,
      resultRaw,
      score: parsed.score,
      color,
    });
  }
  const points = parsePoints(info.get("points") || "");
  if ((rows.length > 0 && games.length === 0) || (points != null && points > 0 && games.length === 0)) {
    throw new Error("Partiju tabula nav atpazīta; iepriekšējie dati saglabāti.");
  }
  if (!info.get("name") || !pageTitle(html)) {
    throw new Error("Spēlētāja lapa nav atpazīta; saglabāti iepriekšējie dati.");
  }
  const fideId = (info.get("fide-id") || "").replace(/\D/g, "");
  return {
    name: info.get("name") ?? "",
    tournamentName: pageTitle(html),
    fideId: fideId === "0" ? "" : fideId,
    points: parsePoints(info.get("points") ?? ""),
    rank: parsePoints(info.get("rank") ?? ""),
    rating: positiveRating(info.get("rating international") ?? "") ?? positiveRating(info.get("rating") ?? ""),
    birthYear: info.get("year of birth") ?? "",
    games,
  };
}

export type TournamentMeta = {
  name: string;
  location: string;
  timeControl: string;
  organizer: string;
  lastUpdate: string;
  eventDate: string;
  startDate: string;
  roundsScheduled: number | null;
  fieldSize: number | null;
  detailsHidden?: boolean;
  /** FIDE-rated ("Rating calculation: Rating international" or a FIDE event ID). */
  fideRated?: boolean;
};

export function parseTournamentMeta(html: string): TournamentMeta {
  const flat = cleanText(
    html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " "),
  );
  const timeMatch = flat.match(/Time control(?:\s*\(([^)]+)\))?\s+(.+?)\s+Location/i);
  const rounds = flat.match(/Number of rounds\s+(\d+)/i)?.[1];
  // Country-specific CSS classes are not a reliable participant count.
  const uploaded = flat.match(/Creator\/Last Upload:\s*(.+?)(?:\s+Search\b|\s+Player\b|\s+Logged\b|$)/i)?.[1]?.trim() ?? "";
  const dateText = flat.match(/\bDate\s+(\d{4}\/\d{2}\/\d{2})(?:\s*(?:to|[-–])\s*(\d{4}\/\d{2}\/\d{2}))?/i);
  const detailsHidden = /(?:id|name)=["'](?:ctl00_P1_|ctl00\$P1\$)?cb_alleDetails["']/i.test(html);
  if (!pageTitle(html) || ((!rounds || !dateText) && !detailsHidden)) throw new Error("Turnīra dati nav atpazīti.");
  return {
    name: pageTitle(html),
    startDate: dateText ? isoDate(dateText[1]) : "",
    location: flat.match(/Location\s+(.+?)\s+Number of rounds/i)?.[1]?.trim() ?? "",
    timeControl: [timeMatch?.[1], timeMatch?.[2]].filter(Boolean).join(" · "),
    organizer: flat.match(/Organizer\(s\)\s+(.+?)\s+Federation/i)?.[1]?.trim() || uploaded,
    lastUpdate: flat.match(/Last update\s+([^,]+)/i)?.[1]?.trim() ?? "",
    eventDate: dateText ? isoDate(dateText[2] || dateText[1]) : "",
    detailsHidden,
    fideRated: /Rating calculation\s+Rating international/i.test(flat) || /FIDE-Event-ID\s+\d+/i.test(flat),
    roundsScheduled: rounds ? Number(rounds) : null,
    fieldSize: null,
  };
}

export type RoundSeat = NextGame & { pending: boolean };

function pairingIsPending(raw: string): boolean {
  const text = raw.replace(/\s/g, "");
  if (!text || /^[-–:.*]+$/.test(text)) return true;
  return !/[01½+]/.test(text) && !text.includes("1/2");
}

type PairingLayout = {
  board: number; whiteSnr: number; blackSnr: number; white: number; black: number; result: number;
  whiteTitle: number; blackTitle: number; whitePts: number; blackPts: number; whiteRtg: number; blackRtg: number;
  whiteFlag: number; blackFlag: number;
};

/** Older pairing layout (and the original test fixture), used when the page has no header row. */
const LEGACY_PAIRING: PairingLayout = {
  board: 0, whiteSnr: 1, blackSnr: 17, white: 4, black: 12, result: 9, whiteTitle: 3, blackTitle: 11,
  whitePts: 8, blackPts: 10, whiteRtg: 7, blackRtg: 15, whiteFlag: 6, blackFlag: 14,
};

/**
 * Columns from the header ("Bo. No. · · White Gr Rtg Pts. Result Pts. · Black Gr Rtg · No.").
 * Layouts differ by organizer: without "Gr", without ratings, without start numbers.
 */
function pairingLayout(html: string): PairingLayout {
  const titles = headerTitles(html, ["White", "Black", "Result"]);
  const white = titles.indexOf("White");
  const black = titles.indexOf("Black");
  const result = titles.indexOf("Result");
  if (white < 0 || black < 0 || result < 0) return LEGACY_PAIRING;
  return {
    board: 0,
    whiteSnr: titles.indexOf("No."),
    blackSnr: titles.lastIndexOf("No."),
    white,
    black,
    result,
    whiteTitle: white - 1,
    blackTitle: black - 1,
    whitePts: titles.indexOf("Pts."),
    blackPts: titles.lastIndexOf("Pts."),
    whiteRtg: titles.indexOf("Rtg"),
    blackRtg: titles.lastIndexOf("Rtg"),
    // Flags are found by their "tn_XXX" class (see federationOf); these are only fallbacks.
    whiteFlag: white - 2,
    blackFlag: black + 3,
  };
}

/** The opponent's federation: the nearest flag cell on their side of the board. */
function federationOf(cells: string[], at: PairingLayout, white: boolean): string {
  const order = white
    ? cells.slice(0, at.white).reverse()
    : cells.slice(at.black + 1);
  for (const cell of order) {
    const fed = federationIn(cell);
    if (fed) return fed;
  }
  return "";
}

/**
 * Round-robin pairing pages list every round in one table, each under a "Round N" row, and
 * ignore the requested round. Returns only the wanted round's part ("" when it is not there);
 * a single-round page is returned unchanged.
 */
function roundSection(html: string, round: number): string {
  const marks = [...html.matchAll(/<td[^>]*colspan="\d+"[^>]*>\s*Round\s+(\d+)\b[^<]*<\/td>/gi)];
  if (marks.length < 2) return html;
  const index = marks.findIndex((mark) => Number(mark[1]) === round);
  if (index < 0) return "";
  const start = marks[index].index ?? 0;
  const end = marks[index + 1]?.index ?? html.length;
  return html.slice(start, end);
}


/**
 * True when every board of the round has a result, false while a game is still on, null when the
 * page has no pairing rows. Until then the places in the ranking are not final.
 */
export function roundFinished(html: string, round: number): boolean | null {
  html = roundSection(html, round);
  const at = pairingLayout(html);
  let boards = 0;
  for (const row of [...extractRows(html, "CRng"), ...extractRows(html, "CRg")]) {
    const cells = splitCells(row);
    if (cells.length <= Math.max(at.white, at.black, at.result)) continue;
    const white = cellText(cells[at.white] ?? "");
    const black = cellText(cells[at.black] ?? "");
    if (white === "White" || !white || !black || isBye(white) || isBye(black) || cells.some((cell) => isBye(cellText(cell)))) continue;
    boards += 1;
    if (pairingIsPending(cellText(cells[at.result] ?? ""))) return false;
  }
  return boards ? true : null;
}
export function parseRoundPairing(
  html: string,
  snr: string,
  round: number,
  pageUrl: string,
  /** Fallback when the page has neither start numbers nor player links. */
  playerName = "",
): RoundSeat | null {
  const wanted = snr.trim();
  const wantedName = playerName ? nameFold(playerName) : "";
  if (!wanted && !wantedName) return null;
  html = roundSection(html, round);
  const at = pairingLayout(html);
  const needed = Math.max(at.white, at.black, at.result);
  // Live chess-results pages mark pairing rows "CRg1/2"; older ones "CRng1/2".
  for (const row of [...extractRows(html, "CRng"), ...extractRows(html, "CRg")]) {
    const cells = splitCells(row);
    if (cells.length <= needed) continue;
    const text = (index: number) => (index >= 0 ? cellText(cells[index] ?? "") : "");
    if (text(at.white) === "White") continue; // header row inside the table
    const whiteSnr = snrIn(cells[at.white]) || text(at.whiteSnr);
    const blackSnr = snrIn(cells[at.black]) || text(at.blackSnr);
    const folded = (index: number) => nameFold(text(index));
    const bySnr = Boolean(wanted) && (whiteSnr === wanted || blackSnr === wanted);
    const isWhite = bySnr ? whiteSnr === wanted : !whiteSnr && Boolean(wantedName) && folded(at.white) === wantedName;
    const isBlack = !isWhite && (bySnr ? blackSnr === wanted : !blackSnr && Boolean(wantedName) && folded(at.black) === wantedName);
    if (!isWhite && !isBlack) continue;
    const side = isWhite
      ? { name: at.black, title: at.blackTitle, pts: at.blackPts, rtg: at.blackRtg, flag: at.blackFlag }
      : { name: at.white, title: at.whiteTitle, pts: at.whitePts, rtg: at.whiteRtg, flag: at.whiteFlag };
    const opponentCell = cells[side.name];
    // A bye has no opponent link; chess-results writes "bye" in a neighbouring cell and leaves the
    // result cell empty, which must not read as "still to be played".
    const bye = !cellText(opponentCell ?? "") || cells.some((cell) => isBye(cellText(cell)));
    const rating = parsePoints(text(side.rtg));
    return {
      round,
      board: parsePoints(text(at.board)) ?? 0,
      color: isWhite ? "white" : "black",
      opponent: bye ? "brīvs" : cellText(opponentCell ?? ""),
      opponentTitle: bye ? "" : text(side.title),
      opponentFideId: opponentCell?.match(/(?:fideid|fide_id|id)=(\d{5,})/i)?.[1],
      opponentSnr: bye ? undefined : snrIn(opponentCell),
      opponentRating: rating && rating > 0 ? rating : null,
      opponentFed: bye ? "" : federationOf(cells, at, !isWhite),
      opponentPoints: bye ? null : parsePoints(text(side.pts)),
      url: pageUrl,
      pending: !bye && pairingIsPending(text(at.result)),
      startsAt: "",
    };
  }
  return null;
}

export function pendingGameFromCard(card: CardParse | null, playerHref: string): NextGame | null {
  if (!card) return null;
  const game = card.games
    // A bye is never "to be played"; if its points were not recognised it must not hold the
    // next round back (2026-11-28: the app stayed on a round-5 bye after round 6 was played).
    .filter((row) => row.result === "unknown" && row.opponent && !isBye(row.opponent))
    .sort((a, b) => a.round - b.round)[0];
  if (!game) return null;
  return {
    round: game.round,
    board: game.board,
    color: game.color,
    opponent: game.opponent,
    opponentFideId: game.opponentFideId,
    opponentSnr: game.opponentSnr,
    opponentTitle: game.opponentTitle,
    opponentRating: game.opponentRating,
    opponentFed: game.opponentFed,
    opponentPoints: game.opponentPoints,
    url: chessResultsHref(playerHref),
    startsAt: "",
  };
}

function longerName(...parts: Array<string | undefined>): string {
  return (
    parts
      .filter((part): part is string => Boolean(part && part.trim()))
      .sort((a, b) => b.length - a.length)[0] ?? ""
  );
}

function nameKey(game: Game): string {
  return `${nameFold(game.opponent)}::${game.opponentFed}`;
}
function opponentKey(game: Game, identities: Map<string, Set<string>>): string {
  if (game.opponentFideId) return `fide:${game.opponentFideId}`;
  const known = identities.get(nameKey(game));
  if (known?.size === 1) return `fide:${[...known][0]}`;
  // Without a verified ID, do not merge namesakes from different clubs.
  return `name:${nameKey(game)}::${foldName(game.opponentClub)}`;
}

/** Short name of a bye round: 0 points means the player was left out of the pairing. */
export function byeName(points: number | null | undefined): string {
  return points === 0 ? "Nav izlozēts" : "Brīva kārta";
}

/** One sentence on a bye; null points means paired as a bye, points not entered yet. */
export function byeLine(points: number | null | undefined): string {
  if (points === 0) return "Šajā kārtā nav izlozēts: partija nav jāspēlē, punkti netiek ieskaitīti.";
  if (points != null && points > 0 && points < 1) return "Pretinieka nav: kārta izlaista ar ½ punktu, partija nav jāspēlē.";
  return "Pretinieka nav: dalībnieku skaits ir nepāra, partija nav jāspēlē.";
}

export function isBye(name: string): boolean {
  return /^(brīvs|bye|spielfrei|not paired|nicht gepaart)$/i.test(name.trim());
}

/** Derived when the dossier is built, so cached player cards get it too. */
function unplayedKind(game: { opponent: string; resultRaw: string }): Game["unplayed"] {
  if (isBye(game.opponent)) return "bye";
  const raw = game.resultRaw.replace(/\s/g, "");
  return raw === "+" || raw === "-" ? "forfeit" : undefined;
}

/** Played over the board: has a result and is neither a forfeit nor a bye. */
export function isPlayed(game: Pick<Game, "score" | "unplayed">): boolean {
  return game.score != null && !game.unplayed;
}

/** Played-game totals for a set of tournaments; forfeits, byes and unplayed rounds are left out. */
export function totalsFor(tournaments: Tournament[]): Dossier["totals"] {
  const games = tournaments.flatMap((tournament) => tournament.games);
  const played = games.filter(isPlayed);
  const ranks = tournaments.flatMap((tournament) => (tournament.rank && tournament.rank > 0 ? [tournament.rank] : []));
  return {
    tournaments: tournaments.filter((tournament) => tournament.games.some((game) => game.score != null)).length,
    games: played.length,
    pending: games.filter((game) => game.score == null).length,
    scored: played.length,
    wins: played.filter((game) => game.result === "win").length,
    draws: played.filter((game) => game.result === "draw").length,
    losses: played.filter((game) => game.result === "loss").length,
    score: played.reduce((sum, game) => sum + (game.score ?? 0), 0),
    bestRank: ranks.length ? Math.min(...ranks) : null,
  };
}

/** Recounts an opponent's record from the given meetings. */
export function opponentRecord(opponent: Opponent, meetings: Game[]): Opponent {
  const played = meetings.filter(isPlayed);
  return {
    ...opponent,
    meetings,
    games: played.length,
    pending: meetings.filter((game) => game.score == null).length,
    scored: played.length,
    wins: played.filter((game) => game.result === "win").length,
    draws: played.filter((game) => game.result === "draw").length,
    losses: played.filter((game) => game.result === "loss").length,
    score: played.reduce((sum, game) => sum + (game.score ?? 0), 0),
  };
}

export function parseRoundClock(html: string): string {
  return roundSchedule(html)?.[2] ?? "";
}

/** Round date as YYYY-MM-DD, or "" when the page does not give it. */
export function parseRoundDate(html: string): string {
  return isoDate(roundSchedule(html)?.[1] ?? "");
}

function roundSchedule(html: string): RegExpMatchArray | null {
  const flat = cleanText(html.replace(/<script[\s\S]*?<\/script>/gi, " "));
  return flat.match(/Round\s+(?:\d+)\s+on\s+([\d/]+)\s+at\s+(\d{1,2}:\d{2})/i);
}

/** The round a pairing page shows, or null; asking for an unpaired round can return another one. */
export function parseRoundNumber(html: string): number | null {
  const flat = cleanText(html.replace(/<script[\s\S]*?<\/script>/gi, " "));
  const found = flat.match(/Round\s+(\d+)\s+on\s+[\d/]+/i)?.[1];
  return found ? Number(found) : null;
}

/** Epoch ms of a Riga wall-clock time, independent of the device timezone. */
export function rigaInstant(day: string, clock: string): number | null {
  const d = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const t = clock.match(/^(\d{1,2}):(\d{2})$/);
  if (!d || !t) return null;
  const wall = Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]);
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Riga", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  const offset = (at: number) => {
    const part = (type: string) => Number(format.formatToParts(new Date(at)).find((p) => p.type === type)?.value);
    return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute")) - at;
  };
  // Second pass settles the offset on DST change days.
  return wall - offset(wall - offset(wall));
}

/** "Kalniņš, Roberts" → "Roberts Kalniņš"; names without a comma stay as they are. */
export function personName(name: string): string {
  const [surname, ...given] = name.split(",");
  const first = given.join(",").trim();
  return first ? `${first} ${surname.trim()}` : name.trim();
}

/** Latvian count words: 1, 21, 31 … take the singular, 11 does not ("21 partija", "11 partijas"). */
export function plural(count: number, one: string, many: string): string {
  return Math.abs(count) % 10 === 1 && Math.abs(count) % 100 !== 11 ? one : many;
}

/** "uzvara", "neizšķirts", "zaudējums"; an unknown result is read from the score when there is one. */
export function resultWord(result: GameResult, score?: number | null): string {
  const outcome = result === "unknown" && score != null ? (score >= 1 ? "win" : score > 0 ? "draw" : "loss") : result;
  return outcome === "win" ? "uzvara" : outcome === "draw" ? "neizšķirts" : outcome === "loss" ? "zaudējums" : "bez rezultāta";
}

export function colorWord(color: PieceColor | string): string {
  return color === "white" ? "baltie" : color === "black" ? "melnie" : "krāsa nav zināma";
}

/** Valters's played games against this name in every tournament (names are the only identity there is). */
export function meetings(tournaments: Tournament[], name: string): Game[] {
  const key = foldName(name);
  if (!key || isBye(name)) return [];
  return tournaments.flatMap((tournament) => tournament.games).filter((game) => foldName(game.opponent) === key && isPlayed(game));
}

/** Lowercases and strips Latvian diacritics; opponent name matching depends on exactly this. */
export function foldName(value: string): string {
  const map: Record<string, string> = {
    ā: "a", č: "c", ē: "e", ģ: "g", ī: "i", ķ: "k", ļ: "l", ņ: "n", š: "s", ū: "u", ž: "z", ŗ: "r",
  };
  return value.toLocaleLowerCase("lv").replace(/[āčēģīķļņšūžŗ]/g, (letter) => map[letter] ?? letter);
}

/** A name for comparing: folded letters, words joined by single spaces. */
export function nameFold(value: string): string {
  return foldName(value).replace(/[^a-z0-9]+/g, " ").trim();
}

/** Readable names for chess-results tiebreak annotations ("Tie Break1: Buchholz …"). */
function tiebreakLabel(raw: string): string {
  const text = raw.toLowerCase();
  if (text.includes("buchholz")) return /cut\s*1/.test(text) ? "Buhholcs bez vājākā" : /median/.test(text) ? "Buhholcs, mediānais" : "Buhholcs";
  if (text.includes("sonneborn") || text.includes("berger")) return "Zonneborns-Bergers";
  if (text.includes("progressive")) return "Progresīvais punktu skaits";
  if (text.includes("direct encounter")) return "Savstarpējā partija";
  if (text.includes("number of wins") || /\bwins?\b/.test(text)) return "Uzvaru skaits";
  if (text.includes("black")) return "Partijas ar melnajiem";
  if (text.includes("average rating")) return "Pretinieku vidējais reitings";
  if (text.includes("fide tie-break") || text.includes("fide tie break")) return "FIDE papildrādītājs";
  return raw.replace(/\(.*$/, "").trim();
}

/**
 * Valters's place on the ranking list ("art=1"): the shared place among equal points, the
 * tiebreak values that decided his exact place, and the FIDE rating change when it is rated.
 */
export function parsePlacing(html: string, playerName: string, snr: string | undefined, withField: boolean): Placing | null {
  const titles = headerTitles(html, ["Name", "Pts."]).map((title) => title.replace(/\u00a0/g, " ").trim());
  if (!titles.length) return null;
  const at = {
    rank: Math.max(0, titles.indexOf("Rk.")),
    name: titles.indexOf("Name"),
    points: titles.indexOf("Pts."),
    change: titles.indexOf("rtg+/-"),
  };
  const tbColumns = titles.flatMap((title, index) => (/^TB\d+$/.test(title) ? [{ index, n: Number(title.slice(2)) }] : []));
  const flat = cleanText(html);
  const tbNames = new Map<number, string>();
  for (const match of flat.matchAll(/Tie Break\s*(\d+)\s*:\s*(.+?)(?=\s+Tie Break\s*\d+\s*:|\s+Chess-Tournament-Results-Server|$)/gi)) {
    tbNames.set(Number(match[1]), tiebreakLabel(match[2]));
  }
  const rows = rankingRows(html)
    .map((row) => {
      const cells = splitCells(row);
      if (cells.length <= Math.max(at.name, at.points)) return null;
      const rank = parsePoints(cellText(cells[at.rank] ?? ""));
      const name = cellText(cells[at.name] ?? "");
      if (!rank || !name || name === "Name") return null;
      return { rank, name, cells, snr: snrIn(cells[at.name]) || snrIn(cells.join(" ")), points: parsePoints(cellText(cells[at.points] ?? "")) };
    })
    .filter((row): row is NonNullable<typeof row> => row != null);
  const folded = nameFold;
  const me = (snr ? rows.find((row) => row.snr === snr) : undefined) ?? rows.find((row) => folded(row.name) === folded(playerName));
  if (!me) return null;
  const same = rows.filter((row) => me.points != null && row.points != null && Math.abs(row.points - me.points) < 0.01);
  const ranks = same.map((row) => row.rank);
  const change = at.change >= 0 ? cellText(me.cells[at.change] ?? "").replace(",", ".") : "";
  const tiebreaks = tbColumns
    .map(({ index, n }) => ({ label: tbNames.get(n) ?? `Papildrādītājs ${n}`, value: cellText(me.cells[index] ?? "") }))
    .filter((tb) => tb.value !== "");
  // Once a later round has a result, the list of an earlier one shows zeros for everybody's tiebreaks:
  // the points are still right, but the order among equal points means nothing.
  const blank = tbColumns.length > 0 && rows.every((row) => tbColumns.every(({ index }) => !parsePoints(cellText(row.cells[index] ?? ""))));
  return {
    from: ranks.length ? Math.min(...ranks) : me.rank,
    to: ranks.length ? Math.max(...ranks) : me.rank,
    tied: Math.max(1, same.length),
    rank: blank && same.length > 1 ? undefined : me.rank,
    points: me.points,
    // Two Buchholz variants are often both just "variabel with parameter": keep them apart.
    tiebreaks: blank ? [] : tiebreaks.map((tb, index, all) => {
      const same = all.slice(0, index).filter((other) => other.label.startsWith(tb.label)).length;
      return same ? { ...tb, label: `${tb.label} (${same + 1}. variants)` } : tb;
    }),
    ratingChange: change && Number.isFinite(Number(change)) ? Number(change) : null,
    ownClass: at.name > 0 ? cellText(me.cells[at.name - 1] ?? "") : "",
    field: withField ? rows.map((row) => row.points ?? 0) : null,
  };
}

/** The tournament's playing schedule ("art=14"): every round's date and start time. */
export function parseSchedule(html: string): ScheduleRow[] {
  const titles = headerTitles(html, ["Round", "Date", "Time"]);
  if (!titles.length) return [];
  const at = { round: titles.indexOf("Round"), date: titles.indexOf("Date"), time: titles.indexOf("Time") };
  const section = html.slice(html.search(/<h2>\s*Playing schedule/i) >= 0 ? html.search(/<h2>\s*Playing schedule/i) : 0);
  const rows: ScheduleRow[] = [];
  for (const row of [...extractRows(section, "CRg"), ...extractRows(section, "CRng")]) {
    const cells = splitCells(row).map(cellText);
    const round = Number(cells[at.round]);
    const date = isoDate(cells[at.date] ?? "");
    const time = (cells[at.time] ?? "").match(/\d{1,2}:\d{2}/)?.[0] ?? "";
    if (Number.isInteger(round) && round > 0 && date && !rows.some((known) => known.round === round)) rows.push({ round, date, time });
  }
  return rows.sort((a, b) => a.round - b.round);
}

/** Tournaments on a federation page ("fed.aspx?fed=LAT"): id, name and kind (Rp/St/Bz). */
export function parseFederationList(html: string): Array<{ id: string; name: string; kind: string }> {
  const found = new Map<string, { id: string; name: string; kind: string }>();
  for (const row of rankingRows(html)) {
    const id = row.match(/tnr(\d+)\.aspx/i)?.[1];
    const name = cleanText(row.match(/<a[^>]*tnr\d+\.aspx[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? "");
    if (!id || !name || found.has(id)) continue;
    found.set(id, { id, name, kind: cleanText(row.match(/<small>([^<]*)<\/small>/i)?.[1] ?? "") });
  }
  return [...found.values()];
}

export function countParticipants(html: string): number | null {
  let count = 0;
  for (const row of rankingRows(html)) {
    const cells = splitCells(row);
    if (cells.map(cellText).some((text) => text.includes(","))) count += 1;
  }
  return count > 0 ? count : null;
}

function newestRating(input: {
  hits: SearchHit[];
  cards: Array<CardParse | null>;
  metas: Array<TournamentMeta | null>;
}): number | null {
  const rated = input.hits
    .map((hit, index) => ({
      date: hit.endDate || input.metas[index]?.eventDate || "",
      rating: input.cards[index]?.rating ?? null,
    }))
    .filter((row) => row.rating != null && row.rating > 0);
  rated.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return rated[0]?.rating ?? null;
}

export function buildDossier(input: {
  hits: SearchHit[];
  cards: Array<CardParse | null>;
  metas: Array<TournamentMeta | null>;
  nextGames: Array<NextGame | null>;
  placings?: Array<Placing | null>;
  schedules?: Array<ScheduleRow[]>;
  /** The last round is still being played on other boards: places are not final yet. */
  provisionals?: boolean[];
  upcoming?: Upcoming[];
  fetchedAt: string;
  nextCheckAt?: string;
  today: string;
  fideId: string;
}): Dossier {
  const tournaments: Tournament[] = input.hits.map((hit, index) => {
    const card = input.cards[index];
    const meta = input.metas[index];
    const location = meta?.location ?? "";
    const name = longerName(meta?.name, card?.tournamentName, hit.tournamentName);
    const games: Game[] = (card?.games ?? []).map((game) => ({
      ...game,
      // Cards cached by older code may hold results it could not read (e.g. a bye's "- 1").
      ...(game.score == null && game.resultRaw ? parseResult(game.resultRaw) : {}),
      unplayed: unplayedKind(game),
      tournamentId: hit.id,
      tournamentName: name,
      tournamentDate: hit.endDate || meta?.eventDate || "",
      location,
    }));
    const nextGame = input.nextGames[index] ?? null;
    const endDate = hit.endDate || meta?.eventDate || "";
    const scoredRounds = new Set(
      games.filter((game) => game.score != null).map((game) => game.round),
    ).size;
    const scheduled = meta?.roundsScheduled ?? null;
    // Before the first result chess-results lists a seeding place and 0 points; that is not a result.
    const started = scoredRounds > 0;
    const live = Boolean(endDate) && (meta?.startDate || endDate) <= input.today && endDate >= input.today;
    return {
      id: hit.id,
      name,
      url: chessResultsHref(hit.tournamentHref || `tnr${hit.id}.aspx?lan=1`),
      playerUrl: chessResultsHref(hit.playerHref),
      startDate: meta?.startDate || endDate,
      endDate,
      rank: started ? (card?.rank ?? hit.rank) : null,
      rounds: hit.rounds,
      fieldSize: hit.fieldSize ?? meta?.fieldSize ?? null,
      club: hit.club,
      fed: hit.fed,
      points: started ? (card?.points ?? null) : null,
      birthYear: card?.birthYear ?? "",
      location,
      timeControl: meta?.timeControl ?? "",
      organizer: meta?.organizer ?? "",
      lastUpdate: meta?.lastUpdate ?? "",
      roundsScheduled: scheduled,
      partial: card == null,
      awaitingPairing: Boolean(live && !nextGame && scheduled != null && scoredRounds < scheduled),
      nextGame,
      placing: input.placings?.[index] ?? null,
      schedule: input.schedules?.[index] ?? [],
      provisional: Boolean(input.provisionals?.[index]),
      fideRated: Boolean(meta?.fideRated),
      games,
    };
  });

  tournaments.sort((a, b) => (a.endDate < b.endDate ? 1 : a.endDate > b.endDate ? -1 : 0));

  const games = tournaments.flatMap((tournament) => tournament.games);
  const byOpponent = new Map<string, Opponent>();
  const identities = new Map<string, Set<string>>();
  for (const game of games) if (game.opponentFideId) {
    const ids = identities.get(nameKey(game)) || new Set<string>();
    ids.add(game.opponentFideId); identities.set(nameKey(game), ids);
  }
  for (const game of games) {
    if (game.unplayed === "bye") continue;
    const key = opponentKey(game, identities);
    let row = byOpponent.get(key);
    if (!row) {
      row = {
        key,
        name: game.opponent,
        club: game.opponentClub,
        fed: game.opponentFed,
        games: 0,
        pending: 0,
        scored: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        score: 0,
        lastDate: "",
        lastTournament: "",
        lastLocation: "",
        meetings: [],
      };
      byOpponent.set(key, row);
    }
    row.meetings.push(game);
  }

  const opponents = [...byOpponent.values()].map((row) => opponentRecord(row, row.meetings));
  for (const opponent of opponents) {
    opponent.meetings.sort((a, b) => {
      const left = isoDate(a.tournamentDate) || a.tournamentDate;
      const right = isoDate(b.tournamentDate) || b.tournamentDate;
      if (left !== right) return left < right ? 1 : -1;
      return b.round - a.round;
    });
    const latest = opponent.meetings[0];
    if (latest) {
      opponent.lastDate = latest.tournamentDate;
      opponent.lastTournament = latest.tournamentName;
      opponent.lastLocation = latest.location;
    }
  }
  opponents.sort((a, b) => b.games - a.games || b.score - a.score || a.name.localeCompare(b.name, "lv"));

  const profile = tournaments[0];
  const missing = tournaments.filter((tournament) => tournament.partial).length;
  const siteName = input.hits.find((hit) => hit.name)?.name || PLAYER.sourceName;

  return {
    player: {
      name: siteName,
      fideId: input.fideId,
      rating: newestRating(input),
      birthYear: tournaments.find((tournament) => tournament.birthYear)?.birthYear ?? "",
      club: profile?.club ?? "",
      fed: profile?.fed ?? "LAT",
    },
    fetchedAt: input.fetchedAt,
    nextCheckAt: input.nextCheckAt || input.fetchedAt,
    today: input.today,
    tournaments,
    opponents,
    totals: totalsFor(tournaments),
    // Hidden tournament descriptions are normal on chess-results and need no notice.
    upcoming: input.upcoming ?? [],
    partialNote: missing > 0 ? "Daļu turnīru lapu neizdevās nolasīt. Spied «Atjaunot», lai mēģinātu vēlreiz." : null,
  };
}

