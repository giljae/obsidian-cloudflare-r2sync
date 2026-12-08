import { describe, it, expect } from "vitest";
import { fingerprintFile } from "../../src/sync/fingerprint";
import { MemoryAdapter } from "../helpers/memory-adapter";

describe("fingerprintFile", () => {
  it("hashes bytes, reports size and mtime, and is binary-safe", async () => {
    const a = new MemoryAdapter();
    await a.writeBinary("pic.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]).buffer);
    const s = await a.stat("pic.png");
    const fp = await fingerprintFile(a, "pic.png");
    expect(fp.size).toBe(6);
    expect(fp.mtime).toBe(s!.mtime);
    expect(fp.fp).toMatch(/^[0-9a-f]{64}$/);
    const again = await fingerprintFile(a, "pic.png");
    expect(again.fp).toBe(fp.fp);
  });
  it("hashes an empty file to the empty SHA-256", async () => {
    const a = new MemoryAdapter();
    await a.writeBinary("empty.md", new ArrayBuffer(0));
    expect((await fingerprintFile(a, "empty.md")).fp).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
  });
});
