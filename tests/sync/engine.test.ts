import { describe, it, expect } from "vitest";
import { SyncEngine, type EngineDeps } from "../../src/sync/engine";
import { JournalStore } from "../../src/sync/journal";
import { readTombstones, writeTombstone } from "../../src/sync/tombstones";
import { defaultExcludePatterns } from "../../src/util/exclude";
import { sha256Hex } from "../../src/crypto/hash";
import { R2Client } from "../../src/r2/client";
import type { R2Config, SkipInfo } from "../../src/types";
import { MemoryAdapter } from "../helpers/memory-adapter";
import { FakeR2 } from "../helpers/fake-r2";

const JOURNAL_PATH = ".obsidian/plugins/cloudflare-vault-sync/journal.json";

function makeEngine(adapter: MemoryAdapter, r2: FakeR2, overrides: Partial<EngineDeps> = {}) {
  const config: R2Config = {
    accountId: "a", bucket: "b", prefix: "vault",
    accessKeyId: "AK", secretAccessKey: "SK", region: "auto", endpoint: "", pathStyle: false,
  };
  const skipped: SkipInfo[] = [];
  const journal = new JournalStore(adapter, JOURNAL_PATH);
  const engine = new SyncEngine({
    adapter,
    client: r2 as unknown as R2Client,
    journal,
    config,
    deviceId: "dev",
    excludePatterns: defaultExcludePatterns(".obsidian", false),
    maxUploadBytes: 256 * 1024 * 1024,
    now: () => 1000,
    onSkip: (skips) => skipped.push(...skips),
    ...overrides,
  });
  return { engine, skipped, journal, config };
}

describe("SyncEngine", () => {
  it("first sync uploads a local-only file and records a journal entry", async () => {
    const a = new MemoryAdapter();
    await a.write("notes/a.md", "hello");
    const r2 = new FakeR2();
    const { engine, journal } = makeEngine(a, r2);
    const res = await engine.sync([]);
    expect(res.success).toBe(true);
    expect(r2.objects.has("vault/notes/a.md")).toBe(true);
    const saved = await journal.load();
    expect(saved!.files["notes/a.md"].etag).toBe(r2.get("vault/notes/a.md")!.etag);
    expect(saved!.files["notes/a.md"].fp).toMatch(/^[0-9a-f]{64}$/);
  });

  it("downloads a remote-only object", async () => {
    const a = new MemoryAdapter();
    const r2 = new FakeR2();
    r2.seed("vault/b.md", "remote");
    const { engine } = makeEngine(a, r2);
    await engine.sync([]);
    expect(await a.read("b.md")).toBe("remote");
  });

  it("uploads a local edit and downloads a remote edit", async () => {
    const a = new MemoryAdapter();
    await a.write("a.md", "v1");
    const r2 = new FakeR2();
    const { engine } = makeEngine(a, r2);
    await engine.sync([]);
    await a.write("a.md", "v2");
    await engine.sync([]);
    expect(new TextDecoder().decode(r2.get("vault/a.md")!.bytes)).toBe("v2");
    r2.seed("vault/a.md", "v3");
    await engine.sync([]);
    expect(await a.read("a.md")).toBe("v3");
  });

  it("conflicts when both sides changed", async () => {
    const a = new MemoryAdapter();
    await a.write("a.md", "base");
    const r2 = new FakeR2();
    const { engine } = makeEngine(a, r2);
    await engine.sync([]);
    await a.write("a.md", "local-change");
    r2.seed("vault/a.md", "remote-change");
    const res = await engine.sync([]);
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0]).toMatchObject({ path: "a.md", mode: "both", ours: "local-change", theirs: "remote-change" });
    expect(await a.read("a.md")).toBe("local-change");
    expect(new TextDecoder().decode(r2.get("vault/a.md")!.bytes)).toBe("remote-change");
  });

  it("conflicts a local edit against a remote deletion", async () => {
    const a = new MemoryAdapter();
    await a.write("a.md", "base");
    const r2 = new FakeR2();
    const { engine } = makeEngine(a, r2);
    await engine.sync([]);
    await a.write("a.md", "edited");
    r2.objects.delete("vault/a.md");
    const res = await engine.sync([]);
    expect(res.conflicts[0]).toMatchObject({ path: "a.md", mode: "local-only", ours: "edited", theirs: "" });
  });

  it("conflicts a remote edit against a local deletion", async () => {
    const a = new MemoryAdapter();
    await a.write("a.md", "base");
    const r2 = new FakeR2();
    const { engine } = makeEngine(a, r2);
    await engine.sync([]);
    await a.remove("a.md");
    r2.seed("vault/a.md", "remote-edit");
    const res = await engine.sync([]);
    expect(res.conflicts[0]).toMatchObject({ path: "a.md", mode: "remote-only", ours: "", theirs: "remote-edit" });
  });

  it("deletes the remote object and writes a tombstone when a file is deleted locally", async () => {
    const a = new MemoryAdapter();
    await a.write("a.md", "base");
    const r2 = new FakeR2();
    const { engine } = makeEngine(a, r2);
    await engine.sync([]);
    await a.remove("a.md");
    await engine.sync([]);
    expect(r2.objects.has("vault/a.md")).toBe(false);
    expect((await readTombstones(r2, "vault")).has("a.md")).toBe(true);
  });

  it("round-trips binary content byte-for-byte", async () => {
    const a = new MemoryAdapter();
    const r2 = new FakeR2();
    const bytes = new Uint8Array([0x89, 0x50, 0x00, 0xff, 0x10]);
    r2.seed("vault/pic.png", bytes);
    const { engine } = makeEngine(a, r2);
    await engine.sync([]);
    expect([...new Uint8Array(await a.readBinary("pic.png"))]).toEqual([...bytes]);
  });

  it("skips a case-only collision and never uploads it", async () => {
    const a = new MemoryAdapter();
    await a.write("Note.md", "a");
    await a.write("note.md", "b");
    const r2 = new FakeR2();
    const { engine, skipped } = makeEngine(a, r2);
    await engine.sync([]);
    expect(skipped.map((s) => s.path).sort()).toEqual(["Note.md", "note.md"]);
    expect([...r2.objects.keys()]).toEqual([]);
  });

  it("re-plans an upload that loses a race (412) and adopts the winner", async () => {
    const a = new MemoryAdapter();
    await a.write("a.md", "same");
    const r2 = new FakeR2();
    const key = "vault/a.md";
    const fp = await sha256Hex(new TextEncoder().encode("same"));
    r2.failPutOnce.add(key);
    r2.headOverride = (k) =>
      k === key ? { etag: "race-etag", size: 4, lastModified: 0, meta: { fingerprint: fp } } : undefined;
    const { engine, journal } = makeEngine(a, r2);
    const res = await engine.sync([]);
    expect(res.success).toBe(true);
    expect(res.conflicts).toHaveLength(0);
    expect(r2.objects.has(key)).toBe(false);
    expect((await journal.load())!.files["a.md"].etag).toBe("race-etag");
  });

  it("treats a moved ETag with no r2sync-fp metadata as a remote change", async () => {
    const a = new MemoryAdapter();
    await a.write("a.md", "base");
    const r2 = new FakeR2();
    const { engine } = makeEngine(a, r2);
    await engine.sync([]);
    r2.seed("vault/a.md", "changed");
    await engine.sync([]);
    expect(await a.read("a.md")).toBe("changed");
  });

  it("skips a file larger than maxUploadBytes and reports it", async () => {
    const a = new MemoryAdapter();
    await a.write("big.bin", "0123456789");
    const r2 = new FakeR2();
    const { engine, skipped } = makeEngine(a, r2, { maxUploadBytes: 4 });
    const res = await engine.sync([]);
    expect(res.success).toBe(true);
    expect(skipped.map((s) => s.path)).toContain("big.bin");
    expect(r2.objects.has("vault/big.bin")).toBe(false);
  });

  it("asks instead of resurrecting when a fresh device has a remotely-deleted file", async () => {
    const a = new MemoryAdapter();
    await a.write("a.md", "local");
    const r2 = new FakeR2();
    await writeTombstone(r2, "vault", { path: "a.md", deletedAt: 1, device: "other" });
    const { engine } = makeEngine(a, r2);
    const res = await engine.sync([]);
    expect(res.conflicts[0]).toMatchObject({ path: "a.md", mode: "local-only" });
    expect(r2.objects.has("vault/a.md")).toBe(false);
  });

  it("resolves a conflict by keeping both copies", async () => {
    const a = new MemoryAdapter();
    await a.write("a.md", "base");
    const r2 = new FakeR2();
    const { engine } = makeEngine(a, r2);
    await engine.sync([]);
    await a.write("a.md", "local-change");
    r2.seed("vault/a.md", "remote-change");
    await engine.sync([]);
    const remaining = await engine.resolveConflict("a.md", { kind: "keep-both" });
    expect(remaining).toBe(0);
    expect(await a.read("a.md")).toBe("remote-change");
    const copy = (await a.list("")).files.find((f) => f.includes("conflict from"));
    expect(copy).toBeDefined();
    expect(await a.read(copy!)).toBe("local-change");
  });
});

describe("SyncEngine — cross-platform and maintenance", () => {
  it("skips a remote object whose name collides with a local file only by case", async () => {
    const a = new MemoryAdapter();
    await a.write("Note.md", "local");
    const r2 = new FakeR2();
    r2.seed("vault/note.md", "remote");
    const { engine, skipped } = makeEngine(a, r2);
    await engine.sync([]);
    expect(skipped.map((s) => s.path).sort()).toEqual(["Note.md", "note.md"]);
    expect(await a.exists("note.md")).toBe(false);
    expect([...r2.objects.keys()]).toEqual(["vault/note.md"]);
  });

  it("skips a remote object with a Windows-invalid name instead of downloading it", async () => {
    const a = new MemoryAdapter();
    const r2 = new FakeR2();
    r2.seed("vault/a:b.md", "remote");
    const { engine, skipped } = makeEngine(a, r2);
    await engine.sync([]);
    expect(skipped.map((s) => s.path)).toContain("a:b.md");
    expect(await a.exists("a:b.md")).toBe(false);
  });

  it("prunes a tombstone older than the retention window", async () => {
    const a = new MemoryAdapter();
    const r2 = new FakeR2();
    await writeTombstone(r2, "vault", { path: "gone.md", deletedAt: 1, device: "old" });
    const { engine } = makeEngine(a, r2, { now: () => 1e12 });
    await engine.sync([]);
    expect([...r2.objects.keys()].some((k) => k.startsWith("vault/.r2sync/tomb/"))).toBe(false);
  });
});

describe("SyncEngine — skip reasons and progress", () => {
  it("reports a human reason for each skipped path", async () => {
    const a = new MemoryAdapter();
    const r2 = new FakeR2();
    r2.seed("vault/a:b.md", "remote");
    const { engine, skipped } = makeEngine(a, r2);
    await engine.sync([]);
    expect(skipped.find((s) => s.path === "a:b.md")!.reason).toMatch(/character/i);
  });

  it("reports progress for transfers", async () => {
    const a = new MemoryAdapter();
    await a.write("a.md", "1");
    await a.write("b.md", "2");
    const r2 = new FakeR2();
    r2.seed("vault/c.md", "3");
    const seen: [number, number][] = [];
    const { engine } = makeEngine(a, r2, { onProgress: (d, t) => seen.push([d, t]) });
    await engine.sync([]);
    expect(seen.at(-1)).toEqual([3, 3]);
  });
});

describe("SyncEngine — preview", () => {
  it("computes counts and writes nothing", async () => {
    const a = new MemoryAdapter();
    await a.write("new.md", "hello");
    const r2 = new FakeR2();
    r2.seed("vault/remote.md", "r");
    const { engine, journal } = makeEngine(a, r2);
    const before = [...r2.objects.keys()].sort();
    const preview = await engine.preview();
    expect(preview.uploads.count).toBe(1);
    expect(preview.downloads.count).toBe(1);
    expect([...r2.objects.keys()].sort()).toEqual(before);
    expect(await a.exists("remote.md")).toBe(false);
    expect(await journal.load()).toBeNull();
  });

  it("reports conflicts without writing", async () => {
    const a = new MemoryAdapter();
    await a.write("a.md", "local");
    const r2 = new FakeR2();
    r2.seed("vault/a.md", "remote");
    const { engine } = makeEngine(a, r2);
    const preview = await engine.preview();
    expect(preview.conflicts).toHaveLength(1);
    expect(await a.read("a.md")).toBe("local");
    expect(new TextDecoder().decode(r2.get("vault/a.md")!.bytes)).toBe("remote");
  });
});

describe("SyncEngine — conflict detail", () => {
  it("marks a binary conflict and does not decode it", async () => {
    const a = new MemoryAdapter();
    await a.writeBinary("a.bin", new Uint8Array([1, 0, 2]).buffer);
    const r2 = new FakeR2();
    const { engine } = makeEngine(a, r2);
    await engine.sync([]);
    await a.writeBinary("a.bin", new Uint8Array([3, 0, 4]).buffer);
    r2.seed("vault/a.bin", new Uint8Array([5, 0, 6]));
    const res = await engine.sync([]);
    expect(res.conflicts[0].binary).toBe(true);
    expect(res.conflicts[0].ours).toBe("");
  });

  it("does not mark an empty text file as binary", async () => {
    const a = new MemoryAdapter();
    await a.write("a.md", "x");
    const r2 = new FakeR2();
    const { engine } = makeEngine(a, r2);
    await engine.sync([]);
    await a.write("a.md", "");
    r2.seed("vault/a.md", "y");
    const res = await engine.sync([]);
    expect(res.conflicts[0].binary).toBe(false);
  });
});

describe("SyncEngine — preview failure", () => {
  it("returns an error instead of throwing", async () => {
    const a = new MemoryAdapter();
    const r2 = new FakeR2();
    (r2 as unknown as { listAll: () => Promise<never> }).listAll = async () => {
      throw new Error("network down");
    };
    const { engine } = makeEngine(a, r2);
    const preview = await engine.preview();
    expect(preview.error).toMatch(/network down/);
    expect(preview.uploads.count).toBe(0);
  });
});

describe("SyncEngine — adopt identical files without a base", () => {
  it("adopts rather than conflicts when both sides hold the same bytes", async () => {
    const a = new MemoryAdapter();
    const bytes = new TextEncoder().encode("same-content-123");
    await a.writeBinary("a.md", bytes.buffer);
    const fp = await sha256Hex(bytes);
    const r2 = new FakeR2();
    r2.seed("vault/a.md", bytes, { "r2sync-fp": fp });
    const { engine, journal } = makeEngine(a, r2);
    const res = await engine.sync([]);
    expect(res.conflicts).toHaveLength(0);
    expect(res.success).toBe(true);
    expect((await journal.load())!.files["a.md"].fp).toBe(fp);
  });
});

describe("SyncEngine — head minimisation", () => {
  it("does not HEAD a remote-only object (nothing local to compare)", async () => {
    const a = new MemoryAdapter();
    const r2 = new FakeR2();
    r2.seed("vault/only-remote.md", "r");
    const { engine } = makeEngine(a, r2);
    await engine.preview();
    expect(r2.headCalls).toBe(0);
  });
});

describe("SyncEngine — first sync into an empty vault", () => {
  /** Writes fail with ENOENT unless the parent folder already exists, as with
   * Obsidian's FileSystemAdapter. */
  class StrictAdapter extends MemoryAdapter {
    async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
      const slash = path.lastIndexOf("/");
      const dir = slash >= 0 ? path.slice(0, slash) : "";
      if (dir && !(await this.exists(dir))) {
        throw new Error(`ENOENT: no such file or directory, open '${path}'`);
      }
      return super.writeBinary(path, data);
    }
  }

  it("creates the folders a downloaded file needs", async () => {
    const a = new StrictAdapter();
    const r2 = new FakeR2();
    r2.seed("vault/Attatchments/a.pdf", "pdf");
    r2.seed("vault/notes/deep/b.md", "note");
    r2.seed("vault/c.md", "root");
    const { engine } = makeEngine(a, r2);

    const res = await engine.sync([]);

    expect(res.success).toBe(true);
    expect(res.error).toBeUndefined();
    expect(await a.read("Attatchments/a.pdf")).toBe("pdf");
    expect(await a.read("notes/deep/b.md")).toBe("note");
    expect(await a.read("c.md")).toBe("root");
  });

  it("previews without creating any folder", async () => {
    const a = new StrictAdapter();
    const r2 = new FakeR2();
    r2.seed("vault/Attatchments/a.pdf", "pdf");
    const { engine } = makeEngine(a, r2);
    await engine.preview();
    expect(await a.exists("Attatchments")).toBe(false);
  });
});
