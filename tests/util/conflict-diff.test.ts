import { describe, it, expect } from "vitest";
import { diffLines } from "../../src/util/conflict-diff";

describe("diffLines", () => {
  it("marks removed and added lines around shared context", () => {
    const out = diffLines("# A\ntime 3pm\n", "# A\ntime 4pm\n");
    expect(out.filter((l) => l.kind === "removed").map((l) => l.text)).toEqual(["time 3pm"]);
    expect(out.filter((l) => l.kind === "added").map((l) => l.text)).toEqual(["time 4pm"]);
  });
  it("returns only same lines for identical text", () => {
    expect(diffLines("a\n", "a\n").every((l) => l.kind === "same")).toBe(true);
  });
});
