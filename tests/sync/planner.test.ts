import { describe, it, expect } from "vitest";
import { planPath } from "../../src/sync/planner";
import type { PlanInput } from "../../src/types";

const row = (p: Partial<PlanInput>) =>
  planPath({ path: "a.md", local: "L0", remote: "R0", hasBaseline: false, ...p });

describe("planPath — no baseline", () => {
  it("uploads, downloads, and conflicts differing first-seen files", () => {
    expect(row({ local: "L+", remote: "R0" }).action).toBe("upload");
    expect(row({ local: "L0", remote: "R+" }).action).toBe("download");
    expect(row({ local: "L+", remote: "R+", localFingerprint: "x", remoteFingerprint: "x" }).action).toBe("adopt");
    expect(row({ local: "L+", remote: "R+", localFingerprint: "x", remoteFingerprint: "y" })).toMatchObject({ action: "conflict", conflictMode: "both" });
  });
});

describe("planPath — with baseline", () => {
  it("propagates single-sided changes", () => {
    expect(row({ hasBaseline: true, local: "LΔ", remote: "R=" }).action).toBe("upload");
    expect(row({ hasBaseline: true, local: "L=", remote: "RΔ" }).action).toBe("download");
    expect(row({ hasBaseline: true, local: "L0", remote: "R=" }).action).toBe("delete-remote");
    expect(row({ hasBaseline: true, local: "L=", remote: "R0" }).action).toBe("delete-local");
    expect(row({ hasBaseline: true, local: "L0", remote: "R0" }).action).toBe("forget");
  });
  it("conflicts edit/delete asymmetry and diverging edits", () => {
    expect(row({ hasBaseline: true, local: "LΔ", remote: "R0" })).toMatchObject({ action: "conflict", conflictMode: "local-only" });
    expect(row({ hasBaseline: true, local: "L0", remote: "RΔ" })).toMatchObject({ action: "conflict", conflictMode: "remote-only" });
    expect(row({ hasBaseline: true, local: "LΔ", remote: "RΔ", localFingerprint: "x", remoteFingerprint: "y" }).conflictMode).toBe("both");
    expect(row({ hasBaseline: true, local: "LΔ", remote: "RΔ", localFingerprint: "x", remoteFingerprint: "x" }).action).toBe("adopt");
  });
  it("treats a changed remote with no fingerprint as divergence, never adoption", () => {
    expect(row({ hasBaseline: true, local: "L=", remote: "RΔ", remoteFingerprint: undefined }).action).toBe("download");
    expect(row({ hasBaseline: true, local: "LΔ", remote: "RΔ", localFingerprint: "x", remoteFingerprint: undefined }).action).toBe("conflict");
  });
});
