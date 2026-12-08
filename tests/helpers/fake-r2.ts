import { META_KEYS } from "../../src/constants";
import { R2Error } from "../../src/r2/errors";
import type { RemoteMeta, RemoteObject } from "../../src/types";

interface StoredObject {
  bytes: Uint8Array;
  etag: string;
  meta?: Record<string, string>;
}

interface HeadSnapshot {
  etag: string;
  size: number;
  lastModified: number;
  meta: RemoteMeta;
}

function decodeMeta(raw?: Record<string, string>): RemoteMeta {
  if (!raw) return {};
  const meta: RemoteMeta = {};
  const schema = raw[META_KEYS.schema];
  if (schema !== undefined) meta.schema = Number(schema);
  const fingerprint = raw[META_KEYS.fingerprint];
  if (fingerprint !== undefined) meta.fingerprint = fingerprint;
  const mtime = raw[META_KEYS.mtime];
  if (mtime !== undefined) meta.mtime = Number(mtime);
  const device = raw[META_KEYS.device];
  if (device !== undefined) meta.device = device;
  return meta;
}

/** A small in-memory stand-in for R2Client, for tests. */
export class FakeR2 {
  objects = new Map<string, StoredObject>();
  /** Simulate an object that appears only when HEADed (a lost upload race). */
  headOverride?: (key: string) => HeadSnapshot | undefined;
  /** Keys whose next conditional PUT fails with a 412. */
  failPutOnce = new Set<string>();
  headCalls = 0;
  private clock = 1;

  seed(key: string, data: string | Uint8Array, meta?: Record<string, string>): StoredObject {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
    const stored = { bytes, etag: `e${this.clock++}`, meta };
    this.objects.set(key, stored);
    return stored;
  }

  get(key: string): StoredObject | undefined {
    return this.objects.get(key);
  }

  async listAll(prefix = ""): Promise<RemoteObject[]> {
    return [...this.objects.keys()]
      .filter((key) => key.startsWith(prefix))
      .sort()
      .map((key) => {
        const o = this.objects.get(key)!;
        return { key, etag: o.etag, size: o.bytes.byteLength, lastModified: 0 };
      });
  }

  async getBytes(key: string): Promise<{ bytes: Uint8Array; etag: string }> {
    const o = this.objects.get(key);
    if (!o) throw new Error(`NoSuchKey ${key}`);
    return { bytes: o.bytes, etag: o.etag };
  }

  async head(key: string): Promise<HeadSnapshot> {
    this.headCalls += 1;
    const override = this.headOverride?.(key);
    if (override) return override;
    const o = this.objects.get(key);
    if (!o) throw new Error(`NoSuchKey ${key}`);
    return { etag: o.etag, size: o.bytes.byteLength, lastModified: 0, meta: decodeMeta(o.meta) };
  }

  async put(
    key: string,
    body: Uint8Array,
    opts?: { contentType?: string; meta?: Record<string, string>; ifMatch?: string; ifNoneMatch?: string }
  ): Promise<{ etag: string }> {
    if (this.failPutOnce.has(key)) {
      this.failPutOnce.delete(key);
      throw new R2Error("412 PreconditionFailed", 412, "PreconditionFailed");
    }
    const current = this.objects.get(key);
    if (opts?.ifNoneMatch === "*" && current) throw new R2Error("412", 412, "PreconditionFailed");
    if (opts?.ifMatch && current && current.etag !== opts.ifMatch) {
      throw new R2Error("412", 412, "PreconditionFailed");
    }
    const stored = { bytes: new Uint8Array(body), etag: `e${this.clock++}`, meta: opts?.meta };
    this.objects.set(key, stored);
    return { etag: stored.etag };
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}
