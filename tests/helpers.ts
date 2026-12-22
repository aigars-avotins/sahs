import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { SqlLike } from "../src/lib/chess/sql-store";
import { buildDossier, parsePlayerCard, parseSearchResults, parseTournamentMeta } from "../src/lib/chess/parse";
export const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.html`, import.meta.url), "utf8");
export function dossier() {
  return buildDossier({ hits: parseSearchResults(fixture("search")), cards: [parsePlayerCard(fixture("player-card"))], metas: [parseTournamentMeta(fixture("tournament"))], nextGames: [null], today: "2026-10-24", fetchedAt: "2026-10-24T09:00:00Z", nextCheckAt: "2099-10-24T09:05:00Z", fideId: "11662255" });
}

/** The Durable Object's SQL storage, in memory. */
export function sqlite(): SqlLike {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...bindings) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) return { toArray: () => statement.all(...bindings) as Record<string, unknown>[] };
      statement.run(...bindings);
      return { toArray: () => [] };
    },
  };
}

const encoder = new TextEncoder();

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, length: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/** What the phone does with a message (RFC 8291 from the receiving side). */
export async function decrypt(body: Uint8Array<ArrayBuffer>, receiver: CryptoKeyPair, auth: Uint8Array<ArrayBuffer>): Promise<string> {
  const salt = body.slice(0, 16);
  const recordSize = new DataView(body.buffer, body.byteOffset).getUint32(16);
  assert.equal(recordSize, 4096);
  const senderRaw = body.slice(21, 21 + body[20]);
  const receiverRaw = new Uint8Array(await crypto.subtle.exportKey("raw", receiver.publicKey));
  const sender = await crypto.subtle.importKey("raw", senderRaw, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: sender }, receiver.privateKey, 256));
  const info = new Uint8Array([...encoder.encode("WebPush: info\0"), ...receiverRaw, ...senderRaw]);
  const ikm = await hkdf(auth, shared, info, 32);
  const cek = await hkdf(salt, ikm, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, body.slice(21 + body[20])));
  assert.equal(plain.at(-1), 2, "a single, last record");
  return new TextDecoder().decode(plain.slice(0, -1));
}
