import type { DataAdapter } from "obsidian";
import { sha256Hex } from "../crypto/hash";

export interface Fingerprint {
  fp: string;
  size: number;
  mtime: number;
}

/** SHA-256 hex of a vault file's plaintext bytes, plus its size and mtime. */
export async function fingerprintFile(adapter: DataAdapter, path: string): Promise<Fingerprint> {
  const stat = await adapter.stat(path);
  if (!stat) throw new Error(`Cannot fingerprint a missing file: ${path}`);
  const bytes = new Uint8Array(await adapter.readBinary(path));
  return { fp: await sha256Hex(bytes), size: stat.size, mtime: stat.mtime };
}
