/*
 * The page's service worker: an offline copy of the page and pairing notifications.
 *
 * - The page ("/") comes from the network first, so online it is always the current one. Offline,
 *   on a server error, or when the server has not answered within NAV_TIMEOUT (weak venue Wi-Fi),
 *   the last good copy is shown instead; its data carries its own time, the page asks for fresh data
 *   once it is open (useCatchUp), and the slow answer still replaces the copy for next time.
 * - Build files (/assets/, names change with every build) come from the cache first; the few fixed
 *   files are shown from the cache and refreshed in the background. At most MAX_FILES are kept.
 * - Server functions and /push/ are never touched.
 * - A push message is a pairing (same tag as the page's own notification), a round result or a day summary (own tags).
 */
const PAGES = "valters-pages-v1";
const FILES = "valters-files-v1";
const MAX_FILES = 80;
/** A blank screen longer than this is worse than an older page that says how old it is. */
const NAV_TIMEOUT = 3000;
const FIXED = new Set(["/bg.jpg", "/favicon.svg", "/icon-192.png", "/apple-touch-icon.png", "/manifest.webmanifest"]);
const TAG = "valters-next";

function kind(url) {
  if (url.origin !== self.location.origin) return null;
  if (url.pathname.startsWith("/assets/")) return "build";
  if (url.pathname.startsWith("/pieces/") || FIXED.has(url.pathname)) return "fixed";
  return null;
}

function isPage(response) {
  return response.ok && !response.redirected && (response.headers.get("Content-Type") || "").includes("text/html");
}

async function trim(cache) {
  const keys = await cache.keys();
  for (const request of keys.slice(0, Math.max(0, keys.length - MAX_FILES))) await cache.delete(request);
}

async function keepFile(request, response) {
  const cache = await caches.open(FILES);
  await cache.put(request, response);
  await trim(cache);
}

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("valters-") && name !== PAGES && name !== FILES) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

async function page(event) {
  let saving = Promise.resolve();
  const network = fetch(event.request).then((response) => {
    if (isPage(response)) {
      const copy = response.clone();
      saving = caches.open(PAGES).then((cache) => cache.put("/", copy));
    }
    return response;
  });
  // The copy is kept up to date even when the saved one answered first.
  event.waitUntil(network.then(() => saving).catch(() => undefined));
  try {
    const response = await Promise.race([network, new Promise((resolve) => setTimeout(resolve, NAV_TIMEOUT))]);
    if (response && response.status < 500) return response;
  } catch {
    // Offline: fall through to the saved copy.
  }
  const saved = await caches.match("/", { cacheName: PAGES, ignoreVary: true });
  // Nothing saved yet: the network's answer (or its error) after all.
  return saved || network;
}

async function build(event) {
  const saved = await caches.match(event.request, { cacheName: FILES, ignoreVary: true });
  if (saved) return saved;
  const response = await fetch(event.request);
  if (response.ok) event.waitUntil(keepFile(event.request, response.clone()));
  return response;
}

async function fixed(event) {
  const saved = await caches.match(event.request, { cacheName: FILES, ignoreVary: true });
  const fresh = fetch(event.request).then((response) => {
    if (response.ok) event.waitUntil(keepFile(event.request, response.clone()));
    return response;
  });
  if (!saved) return fresh;
  event.waitUntil(fresh.catch(() => undefined));
  return saved;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (request.mode === "navigate") {
    if (url.origin === self.location.origin && url.pathname === "/") event.respondWith(page(event));
    return;
  }
  const type = kind(url);
  if (type === "build") event.respondWith(build(event));
  else if (type === "fixed") event.respondWith(fixed(event));
});

/** The page lists the files it loaded before this worker controlled it; keep those and the page. */
async function remember(urls) {
  const files = await caches.open(FILES);
  for (const raw of urls.slice(0, MAX_FILES)) {
    let url;
    try {
      url = new URL(raw, self.location.origin);
    } catch {
      continue;
    }
    if (!kind(url) || (await files.match(url.href, { ignoreVary: true }))) continue;
    try {
      const response = await fetch(url.href);
      if (response.ok) await files.put(url.href, response);
    } catch {
      // Offline already: the next visit tries again.
    }
  }
  await trim(files);
  const pages = await caches.open(PAGES);
  if (await pages.match("/", { ignoreVary: true })) return;
  try {
    const response = await fetch("/");
    if (isPage(response)) await pages.put("/", response);
  } catch {
    // The next visit keeps it.
  }
}

self.addEventListener("message", (event) => {
  const data = event.data;
  if (data && data.type === "remember" && Array.isArray(data.urls)) event.waitUntil(remember(data.urls.filter((url) => typeof url === "string")));
});

function fromBase64Url(text) {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

function post(path, body) {
  return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
}

async function showPairing(data) {
  let message = {};
  try {
    message = data ? data.json() : {};
  } catch {
    message = {};
  }
  const title = typeof message.title === "string" ? message.title : "Nākamā partija";
  const body = typeof message.body === "string" ? message.body : "chess-results publicēja nākamās kārtas pārus.";
  // The page may already show this very pairing: replace it quietly. A new pairing rings even if
  // the previous one is still on screen.
  // Results and day summaries come with their own tag, so they do not replace the pairing.
  const tag = typeof message.tag === "string" && /^valters-[a-z]+$/.test(message.tag) ? message.tag : TAG;
  const shown = await self.registration.getNotifications({ tag }).catch(() => []);
  const same = shown.some((notification) => notification.body === body);
  await self.registration.showNotification(title, { body, tag, renotify: !same, lang: "lv", icon: "/icon-192.png", data: { url: "/" } });
}

self.addEventListener("push", (event) => {
  event.waitUntil(showPairing(event.data));
});

/** The push service replaced the subscription: subscribe again with the site's key and tell the server. */
async function resubscribe(old) {
  try {
    const response = await fetch("/push/key", { cache: "no-store" });
    if (!response.ok) return;
    const key = fromBase64Url((await response.text()).trim());
    const subscription =
      (await self.registration.pushManager.getSubscription()) ||
      (await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    // The server copies this phone's choice ("only pairings") from the old subscription.
    await post("/push/subscribe", { ...subscription.toJSON(), previous: old ? old.endpoint : undefined });
    if (old && old.endpoint !== subscription.endpoint) await post("/push/unsubscribe", { endpoint: old.endpoint });
  } catch {
    // The page renews the subscription on its next visit.
  }
}

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(resubscribe(event.oldSubscription));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
