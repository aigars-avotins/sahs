/**
 * Every visitor gets the same page and data, so a short edge cache answers repeat loads
 * without waking the Durable Object. Kept well under the 30-second refresh interval of a
 * running tournament, so the page is at most this much older than the cache server's data.
 */
export const EDGE_SECONDS = 10;

/**
 * The cache key for a request, or null when it must not be cached. The deploy version is part of
 * the key: right after a deploy the edge must not hand out the previous version's page, which
 * points at stylesheet and script files the new deploy no longer has.
 */
export function edgeCacheKey(request: Request, version = ""): string | null {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  const keyed = (href: string) => {
    if (!version) return href;
    const key = new URL(href);
    key.searchParams.set("__deploy", version);
    return key.href;
  };
  // Query strings on the page are ignored, so random ones cannot bypass the cache.
  if (url.pathname === "/") return keyed(`${url.origin}/`);
  // Data refreshes: only the framework's own calls (it rejects others), keyed by function and payload.
  if (url.pathname.startsWith("/_serverFn/") && request.headers.get("x-tsr-serverFn") === "true") return keyed(url.href);
  return null;
}

/**
 * Files that exist are served before the Worker runs, so a build file reaching it is one this
 * deploy does not have (an old page asking for the previous version's script). A plain 404 that
 * nothing stores, instead of the HTML error page, which a browser would try to use as a stylesheet.
 */
export function missingAsset(request: Request): Response | null {
  if (!new URL(request.url).pathname.startsWith("/assets/")) return null;
  return new Response("Nav atrasts.\n", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
