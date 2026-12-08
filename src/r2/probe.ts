import { joinPrefix } from "./endpoint";

/** The slice of the client a write probe needs, so tests can pass a fake. */
export interface WriteProbeClient {
  put(key: string, body: Uint8Array, opts?: { contentType?: string }): Promise<{ etag: string }>;
  delete(key: string, opts?: { ifMatch?: string }): Promise<void>;
}

/**
 * Write a tiny object under the prefix and delete it, to prove the R2 token
 * has write access (a read-only token still lists objects but cannot upload).
 */
export async function probeWriteAccess(client: WriteProbeClient, prefix: string): Promise<void> {
  const key = joinPrefix(prefix, ".r2sync-writetest");
  await client.put(key, new TextEncoder().encode("r2sync-write-test"), {
    contentType: "text/plain",
  });
  await client.delete(key);
}
