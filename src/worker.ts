import handler from "@tanstack/react-start/server-entry";
export { ChessCache } from "./chess-cache";
import { EDGE_SECONDS, edgeCacheKey, missingAsset } from "./lib/edge-cache";
import { pushRoute, type PushEnv } from "./lib/push/routes";
import { calendarRoute } from "./lib/calendar";

/**
 * Baseline security headers for the pages and server functions this Worker answers
 * (static files are served by Cloudflare before the Worker runs). No CSP yet: the
 * hydration and theme scripts are inline.
 */
const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) if (!headers.has(name)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * The short lifetime (EDGE_SECONDS) is only for Cloudflare's edge copy. Browsers must revalidate every time:
 * the zone's "Browser Cache TTL" (4 h) would otherwise raise a short max-age to hours.
 */
function forBrowser(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-cache");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** `version_metadata` in wrangler.jsonc: changes with every deploy. Absent in local Node runs. */
type Env = PushEnv & { CF_VERSION_METADATA?: { id?: string } };

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const missing = missingAsset(request);
    if (missing) return withSecurityHeaders(missing);
    // Pairing notifications for closed pages: never cached, answered by the Durable Object.
    const push = await pushRoute(request, env);
    if (push) return withSecurityHeaders(push);
    // The calendar feed family calendars subscribe to.
    const calendar = await calendarRoute(request, env as Parameters<typeof calendarRoute>[1]);
    if (calendar) return withSecurityHeaders(calendar);
    const key = edgeCacheKey(request, env?.CF_VERSION_METADATA?.id ?? "");
    // Workers expose the zone cache as caches.default (not in the DOM CacheStorage type).
    const cache = key && typeof caches !== "undefined" ? (caches as unknown as { default: Cache }).default : null;
    if (cache && key) {
      const hit = await cache.match(key);
      if (hit) return forBrowser(hit);
    }
    const response = withSecurityHeaders(await handler.fetch(request));
    if (cache && key && response.status === 200 && !response.headers.has("Set-Cookie")) {
      const stored = new Response(response.clone().body, response);
      stored.headers.set("Cache-Control", `public, max-age=${EDGE_SECONDS}`);
      ctx.waitUntil(cache.put(key, stored));
    }
    // HEAD of the page gets the same browser rule as its GET (it is never stored at the edge).
    return key || request.method === "HEAD" ? forBrowser(response) : response;
  },
};
