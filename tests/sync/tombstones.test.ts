import { describe, it, expect } from "vitest";
import { tombObjectKey, writeTombstone, readTombstones, pruneTombstones } from "../../src/sync/tombstones";
import { FakeR2 } from "../helpers/fake-r2";

describe("tombstones", () => {
  it("writes, reads, and prunes tombstones under the reserved dir", async () => {
    const r2 = new FakeR2();
    await writeTombstone(r2, "vault", { path: "a.md", deletedAt: 100, device: "d1" });
    expect(await tombObjectKey("a.md")).toMatch(/^\.r2sync\/tomb\/[0-9a-f]{64}\.json$/);
    const map = await readTombstones(r2, "vault");
    expect(map.get("a.md")).toEqual({ path: "a.md", deletedAt: 100, device: "d1" });
    await writeTombstone(r2, "vault", { path: "old.md", deletedAt: 1, device: "d1" });
    expect(await pruneTombstones(r2, "vault", 1000, 950)).toBe(1);
    expect((await readTombstones(r2, "vault")).has("old.md")).toBe(false);
  });
});
