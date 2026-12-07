/**
 * Registers the service worker that keeps the last page for offline use (public/sw.js) and tells it
 * which files this page loaded before the worker controlled it, so even a first visit is kept.
 */
export function keepOfflineCopy() {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker
    .register("/sw.js")
    .then(() => navigator.serviceWorker.ready)
    .then((registration) => {
      const urls = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => name.startsWith(`${location.origin}/`));
      registration.active?.postMessage({ type: "remember", urls: [...new Set(urls)] });
    })
    .catch(() => undefined);
}
