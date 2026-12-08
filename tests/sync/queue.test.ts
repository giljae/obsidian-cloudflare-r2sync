import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SyncQueue } from "../../src/sync/queue";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("SyncQueue", () => {
  it("coalesces debounced changes and runs one sync", async () => {
    const calls: string[][] = [];
    const statuses: string[] = [];
    const q = new SyncQueue(
      async (changed) => { calls.push(changed); return { success: true, conflicts: [], skipped: [] }; },
      { debounceMs: 100, onStatus: (s) => statuses.push(s) }
    );
    q.enqueue("a.md"); q.enqueue("b.md");
    await vi.advanceTimersByTimeAsync(150);
    expect(calls).toEqual([["a.md", "b.md"]]);
    expect(statuses).toContain("idle");
    q.stop();
  });
  it("serialises runExclusive behind an in-flight sync", async () => {
    const order: string[] = [];
    const q = new SyncQueue(
      async () => { order.push("sync"); return { success: true, conflicts: [], skipped: [] }; },
      { debounceMs: 0, onStatus: () => {} }
    );
    const a = q.runExclusive(async () => { order.push("first"); });
    const b = q.runExclusive(async () => { order.push("second"); });
    await Promise.all([a, b]);
    expect(order).toEqual(["first", "second"]);
    q.stop();
  });
});
