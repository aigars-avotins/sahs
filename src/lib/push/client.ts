import { safeStorage } from "../storage";
import { fromBase64Url } from "./webpush";

/** "pairings": this phone wants only the next opponent; otherwise also results and day summaries. */
export const PUSH_KINDS_KEY = "valters-alert-kinds";

/**
 * The browser side of pairing notifications for a closed page (Web Push). On iPhone this exists
 * only when the page was added to the Home Screen; elsewhere it needs a service worker.
 */
export function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && typeof Notification !== "undefined";
}

function sameKey(current: ArrayBuffer | null | undefined, wanted: Uint8Array): boolean {
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return bytes.length === wanted.length && bytes.every((byte, index) => byte === wanted[index]);
}

async function post(path: string, body: unknown): Promise<Response> {
  return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
}

/**
 * Subscribes this browser (or renews it with the site's current key) and tells the server.
 * Needs notification permission already granted. True when the server has the subscription.
 */
export async function enablePush(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== "granted") return false;
  try {
    await navigator.serviceWorker.register("/sw.js");
    const registration = await navigator.serviceWorker.ready;
    const response = await fetch("/push/key", { cache: "no-store" });
    if (!response.ok) return false;
    const key = fromBase64Url((await response.text()).trim());
    let subscription = await registration.pushManager.getSubscription();
    if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const only = safeStorage.get(PUSH_KINDS_KEY) === "pairings" ? "pairings" : "all";
    return (await post("/push/subscribe", { ...subscription.toJSON(), only })).ok;
  } catch {
    return false;
  }
}

/** Removes this browser's subscription here and on the server. */
export async function disablePush(): Promise<void> {
  if (!pushSupported()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    await post("/push/unsubscribe", { endpoint: subscription.endpoint }).catch(() => undefined);
    await subscription.unsubscribe();
  } catch {
    /* nothing left to undo */
  }
}
