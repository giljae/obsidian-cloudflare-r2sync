/**
 * SHA-256 and HMAC-SHA256 primitives.
 *
 * Obsidian's desktop and mobile webviews both expose `crypto.subtle`, but it
 * can be restricted, so `hash-wasm` (pure JS) is the fallback. Neither path
 * touches Node globals, which keeps mobile working.
 */

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

/** A fresh ArrayBuffer copy, so `crypto.subtle` gets a plain `BufferSource`. */
function toBufferSource(data: Uint8Array | string): ArrayBuffer {
  const src = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const out = new ArrayBuffer(src.byteLength);
  new Uint8Array(out).set(src);
  return out;
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest("SHA-256", toBufferSource(data));
    return toHex(new Uint8Array(digest));
  }
  const { sha256 } = await import("hash-wasm");
  return sha256(typeof data === "string" ? new TextEncoder().encode(data) : data);
}

export async function hmacSha256(key: Uint8Array, data: string): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const cryptoKey = await subtle.importKey(
      "raw",
      toBufferSource(key),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const signature = await subtle.sign("HMAC", cryptoKey, toBufferSource(data));
    return new Uint8Array(signature);
  }
  const { createHMAC, createSHA256 } = await import("hash-wasm");
  const hmac = await createHMAC(createSHA256(), key);
  hmac.init();
  hmac.update(new TextEncoder().encode(data));
  return hmac.digest("binary");
}
