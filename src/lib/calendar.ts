import { shortTournamentName } from "./chess/parse";
import { chessResultsHref } from "./chess/source-url";
import { CACHE_OBJECT } from "./chess/config";
import type { Dossier, LoadResult, Tournament, Upcoming } from "./chess/types";

/** One tournament as a calendar entry: whole days, start to end. */
export type CalendarRow = Pick<Upcoming, "id" | "name" | "startDate" | "endDate" | "location" | "url">;

const escape = (text: string) => text.replace(/([,;\\])/g, "\\$1").replace(/\r?\n/g, " ");
const day = (iso: string) => iso.replace(/-/g, "");
const bytes = new TextEncoder();

/** RFC 5545: lines over 75 bytes go on as lines that start with a space (Latvian letters are 2 bytes). */
export function fold(line: string): string {
  if (bytes.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let part = "", size = 0;
  for (const char of line) {
    const width = bytes.encode(char).length;
    if (size + width > 75) { parts.push(part); part = " "; size = 1; }
    part += char; size += width;
  }
  return [...parts, part].join("\r\n");
}

function event(row: CalendarRow, stamp: string): string[] {
  const next = new Date(`${row.endDate || row.startDate}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return [
    "BEGIN:VEVENT",
    `UID:${row.id}@saha`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${day(row.startDate || row.endDate)}`,
    `DTEND;VALUE=DATE:${next.toISOString().slice(0, 10).replace(/-/g, "")}`,
    `SUMMARY:${escape(row.name)}`,
    row.location ? `LOCATION:${escape(row.location)}` : "",
    `URL:${row.url}`,
    "END:VEVENT",
  ].filter(Boolean);
}

/** An iCalendar file (RFC 5545) with these tournaments; `name` titles a subscribed calendar. */
export function icsFile(rows: CalendarRow[], name?: string, now = new Date()): string {
  const stamp = `${now.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//saha//LV",
    "CALSCALE:GREGORIAN",
    ...(name ? [`X-WR-CALNAME:${escape(name)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT6H", "X-PUBLISHED-TTL:PT6H"] : []),
    ...rows.flatMap((row) => event(row, stamp)),
    "END:VCALENDAR",
  ].map((line) => `${fold(line)}\r\n`).join("");
}

/** An entered tournament in the shape a calendar entry needs. */
export function enteredRow(tournament: Tournament): CalendarRow {
  return {
    id: tournament.id,
    name: shortTournamentName(tournament.name),
    startDate: tournament.startDate || tournament.endDate,
    endDate: tournament.endDate,
    url: chessResultsHref(tournament.playerUrl || tournament.url),
    location: tournament.location,
  };
}

/** Valters's tournaments for a subscribed calendar: the last year and everything entered ahead. */
export function calendarFeed(dossier: Dossier): string {
  const since = `${Number(dossier.today.slice(0, 4)) - 1}${dossier.today.slice(4)}`;
  const rows = dossier.tournaments.filter((t) => (t.endDate || t.startDate) >= since).map(enteredRow);
  return icsFile(rows, "Valtera šaha turnīri");
}

type CalendarEnv = { CHESS_CACHE?: { idFromName(name: string): DurableObjectId; get(id: DurableObjectId): { fetch(input: string): Promise<Response> } } };

/** GET /calendar.ics: the feed calendars subscribe to (webcal://). Null for every other path. */
export async function calendarRoute(request: Request, env: CalendarEnv): Promise<Response | null> {
  if (new URL(request.url).pathname !== "/calendar.ics") return null;
  const namespace = env?.CHESS_CACHE;
  if (!namespace || (request.method !== "GET" && request.method !== "HEAD")) return new Response("Nav pieejams.\n", { status: namespace ? 405 : 404 });
  const later = () => new Response("Dati vēl nav pieejami.\n", { status: 503, headers: { "Retry-After": "600" } });
  let result: LoadResult;
  try {
    result = (await (await namespace.get(namespace.idFromName(CACHE_OBJECT)).fetch("https://cache/")).json()) as LoadResult;
  } catch {
    return later();
  }
  if (!result.ok) return later();
  return new Response(request.method === "HEAD" ? null : calendarFeed(result.dossier), {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "public, max-age=1800", "Content-Disposition": 'inline; filename="valters.ics"' },
  });
}
