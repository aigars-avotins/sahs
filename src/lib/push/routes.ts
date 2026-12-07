import { CACHE_OBJECT } from "../chess/config";

/** What the Worker needs from the Durable Object for push (its RPC methods). */
export interface PushStub {
  pushKey(): Promise<string>;
  subscribe(input: unknown): Promise<"ok" | "invalid" | "busy">;
  unsubscribe(endpoint: string): Promise<void>;
}
export type PushEnv = { CHESS_CACHE?: { idFromName(name: string): DurableObjectId; get(id: DurableObjectId): unknown } };

const LIMIT = 4096;

function plain(status: number, text: string): Response {
  return new Response(`${text}\n`, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

async function readJson(request: Request): Promise<unknown> {
  if (Number(request.headers.get("Content-Length") || 0) > LIMIT) return undefined;
  const text = await request.text();
  if (text.length > LIMIT) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * /push/key (GET), /push/subscribe and /push/unsubscribe (POST from this site's own page).
 * Null for every other path.
 */
export async function pushRoute(request: Request, env: PushEnv, stubFor?: () => PushStub): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/push/")) return null;
  const namespace = env?.CHESS_CACHE;
  if (!stubFor && !namespace) return plain(404, "Paziņojumi šeit nav pieejami.");
  const stub = stubFor ? stubFor() : (namespace!.get(namespace!.idFromName(CACHE_OBJECT)) as PushStub);
  if (url.pathname === "/push/key") {
    if (request.method !== "GET") return plain(405, "Tikai GET.");
    return new Response(await stub.pushKey(), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  if (url.pathname !== "/push/subscribe" && url.pathname !== "/push/unsubscribe") return plain(404, "Nav atrasts.");
  if (request.method !== "POST") return plain(405, "Tikai POST.");
  // A browser always sends Origin with a POST; another site's page must not change subscriptions.
  if (request.headers.get("Origin") !== url.origin) return plain(403, "Cita vietne.");
  const body = await readJson(request);
  if (body === undefined) return plain(400, "Nederīgs pieprasījums.");
  if (url.pathname === "/push/unsubscribe") {
    const endpoint = (body as { endpoint?: unknown })?.endpoint;
    if (typeof endpoint === "string" && endpoint.length <= 1024) await stub.unsubscribe(endpoint);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  const outcome = await stub.subscribe(body);
  if (outcome === "busy") return plain(429, "Pārāk daudz pieteikumu. Mēģini pēc stundas.");
  if (outcome === "invalid") return plain(400, "Nederīgs abonements.");
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
