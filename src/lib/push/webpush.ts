/*
 * Web Push without a library: RFC 8291 message encryption (aes128gcm, RFC 8188) and RFC 8292
 * VAPID signatures, with WebCrypto only, so the same code runs in the Worker, in Node tests and in
 * the browser (which needs only the base64url helpers).
 */

const encoder = new TextEncoder();

/** Contact for push services (RFC 8292 "sub"): the site itself, no personal address. */
const SUBJECT = "https://saha.kalns.eu";
/** A pairing or a round's result is old news an hour later: a phone that is off longer gets nothing. */
export const PUSH_TTL = 60 * 60;
/** A summary, a morning note or a new entry still says something half a day later. */
export const LASTING_TTL = 12 * PUSH_TTL;
/** One record holds the whole message: payloads here are a few hundred bytes. */
const RECORD_SIZE = 4096;

type Bytes = Uint8Array<ArrayBuffer>;

export function toBase64Url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Throws on characters outside base64url. */
export function fromBase64Url(text: string): Bytes {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error("Nav base64url.");
  const padded = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/**
 * The encrypted request body for one subscription (RFC 8291 section 3, RFC 8188 section 2).
 * `fixed` is only for the RFC's own test vector; real messages get a fresh salt and key pair.
 */
export async function encryptPayload(
  plaintext: Uint8Array,
  subscriberKey: Bytes,
  authSecret: Bytes,
  fixed?: { salt: Bytes; serverKeys: CryptoKeyPair },
): Promise<Bytes> {
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const server = fixed?.serverKeys ?? ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair);
  const serverPublic = new Uint8Array(await crypto.subtle.exportKey("raw", server.publicKey));
  const subscriber = await crypto.subtle.importKey("raw", subscriberKey, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: subscriber }, server.privateKey, 256));
  // 3.4: the input keying material mixes in the subscription's auth secret and both public keys.
  const ikm = await hkdf(authSecret, shared, concat(encoder.encode("WebPush: info\0"), subscriberKey, serverPublic), 32);
  const cek = await hkdf(salt, ikm, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  // 0x02 marks the last (here the only) record; no padding.
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));
  const header = new Uint8Array(21 + serverPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = serverPublic.length;
  header.set(serverPublic, 21);
  return concat(header, ciphertext);
}

/** The site's VAPID key pair: the public half goes to browsers, the private half signs each send. */
export type VapidKeys = { publicKey: string; privateJwk: JsonWebKey };

export async function createVapidKeys(): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const publicKey = toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));
  const privateJwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  return { publicKey, privateJwk };
}

/** RFC 8292: `vapid t=<JWT signed for the push service's origin>, k=<public key>`. */
export async function vapidHeader(endpoint: string, keys: VapidKeys, now = Date.now()): Promise<string> {
  const json = (value: unknown) => toBase64Url(encoder.encode(JSON.stringify(value)));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: SUBJECT };
  const unsigned = `${json({ typ: "JWT", alg: "ES256" })}.${json(claims)}`;
  const key = await crypto.subtle.importKey("jwk", keys.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  // WebCrypto gives the raw r||s signature JWS ES256 wants.
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encoder.encode(unsigned)));
  return `vapid t=${unsigned}.${toBase64Url(signature)}, k=${keys.publicKey}`;
}

export type PushTarget = { endpoint: string; p256dh: string; auth: string };

/** Sends one notification; returns the push service's status (201 accepted, 404/410 gone). */
export async function sendPush(target: PushTarget, payload: string, keys: VapidKeys, fetcher: typeof fetch, now = Date.now(), ttl = PUSH_TTL): Promise<number> {
  const body = await encryptPayload(encoder.encode(payload), fromBase64Url(target.p256dh), fromBase64Url(target.auth));
  const response = await fetcher(target.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidHeader(target.endpoint, keys, now),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttl),
      Urgency: "high",
    },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  return response.status;
}
