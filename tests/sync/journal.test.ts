import { describe, it, expect } from "vitest";
import { JournalStore, emptyJournal, destinationFingerprint } from "../../src/sync/journal";
import { MemoryAdapter } from "../helpers/memory-adapter";
import type { R2Config } from "../../src/types";

const config: R2Config = { accountId: "a", bucket: "b", prefix: "p", accessKeyId: "", secretAccessKey: "", region: "auto", endpoint: "", pathStyle: false };

describe("JournalStore", () => {
  it("round-trips a journal and returns null before any save", async () => {
    const store = new JournalStore(new MemoryAdapter(), "plugins/cloudflare-vault-sync/journal.json");
    expect(await store.load()).toBeNull();
    const j = emptyJournal(await destinationFingerprint(config));
    j.files["a.md"] = { fp: "h", etag: "e", size: 1, mtime: 2, device: "d", syncedAt: 3 };
    await store.save(j);
    expect((await store.load())!.files["a.md"].fp).toBe("h");
  });
  it("changes the destination fingerprint when bucket or prefix changes", async () => {
    const a = await destinationFingerprint(config);
    expect(await destinationFingerprint({ ...config, prefix: "other" })).not.toBe(a);
    expect(await destinationFingerprint({ ...config, bucket: "other" })).not.toBe(a);
  });
});
