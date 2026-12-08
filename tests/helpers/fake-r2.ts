import type { RemoteObject } from "../../src/types";

interface StoredObject {
  bytes: Uint8Array;
  etag: string;
  meta?: Record<string, string>;
}

/** A small in-memory stand-in for R2Client, for tests. */
export class FakeR2 {
  objects = new Map<string, StoredObject>();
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

  async put(
    key: string,
    body: Uint8Array,
    opts?: { contentType?: string; meta?: Record<string, string>; ifMatch?: string; ifNoneMatch?: string }
  ): Promise<{ etag: string }> {
    const current = this.objects.get(key);
    if (opts?.ifNoneMatch === "*" && current) throw new Error("412 PreconditionFailed");
    if (opts?.ifMatch && current && current.etag !== opts.ifMatch) throw new Error("412 PreconditionFailed");
    const stored = { bytes: new Uint8Array(body), etag: `e${this.clock++}`, meta: opts?.meta };
    this.objects.set(key, stored);
    return { etag: stored.etag };
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}
