import { TOMB_DIR } from "../constants";
import { sha256Hex } from "../crypto/hash";
import { joinPrefix, stripPrefix } from "../r2/endpoint";
import type { RemoteObject } from "../types";

export interface Tombstone {
  path: string;
  deletedAt: number;
  device: string;
}

/** The slice of the S3 client tombstones need, so tests can pass a fake. */
export interface TombstoneBackend {
  listAll(prefix: string): Promise<RemoteObject[]>;
  getBytes(key: string): Promise<{ bytes: Uint8Array; etag: string }>;
  put(key: string, body: Uint8Array, opts?: { contentType?: string }): Promise<{ etag: string }>;
  delete(key: string): Promise<void>;
}

/** The reserved key (relative to the bucket prefix) for a path's tombstone. */
export async function tombObjectKey(path: string): Promise<string> {
  return `${TOMB_DIR}/${await sha256Hex(path)}.json`;
}

export async function readTombstones(
  client: TombstoneBackend,
  prefix: string
): Promise<Map<string, Tombstone>> {
  const listing = await client.listAll(joinPrefix(prefix, `${TOMB_DIR}/`));
  const out = new Map<string, Tombstone>();
  for (const obj of listing) {
    const rel = stripPrefix(prefix, obj.key);
    if (rel === null || !rel.startsWith(`${TOMB_DIR}/`)) continue;
    try {
      const { bytes } = await client.getBytes(obj.key);
      const tomb = JSON.parse(new TextDecoder().decode(bytes)) as Tombstone;
      if (tomb && typeof tomb.path === "string") out.set(tomb.path, tomb);
    } catch {
      /* skip an unreadable tombstone */
    }
  }
  return out;
}

export async function writeTombstone(
  client: TombstoneBackend,
  prefix: string,
  tomb: Tombstone
): Promise<void> {
  const key = joinPrefix(prefix, await tombObjectKey(tomb.path));
  await client.put(key, new TextEncoder().encode(JSON.stringify(tomb)), {
    contentType: "application/json",
  });
}

export async function pruneTombstones(
  client: TombstoneBackend,
  prefix: string,
  now: number,
  maxAgeMs: number
): Promise<number> {
  const listing = await client.listAll(joinPrefix(prefix, `${TOMB_DIR}/`));
  let removed = 0;
  for (const obj of listing) {
    try {
      const { bytes } = await client.getBytes(obj.key);
      const tomb = JSON.parse(new TextDecoder().decode(bytes)) as Tombstone;
      if (now - tomb.deletedAt > maxAgeMs) {
        await client.delete(obj.key);
        removed++;
      }
    } catch {
      /* skip an unreadable tombstone */
    }
  }
  return removed;
}
