import { describe, it, expect } from "vitest";
import { findUnsafePaths } from "../../src/util/path-safety";

describe("findUnsafePaths", () => {
  it("flags a case-only collision on both paths", () => {
    const out = findUnsafePaths(["Note.md", "note.md"]);
    expect(out.map((u) => u.path).sort()).toEqual(["Note.md", "note.md"]);
    expect(out.every((u) => u.kind === "case-collision")).toBe(true);
  });
  it("flags Windows-invalid names, trailing dots, and non-NFC names", () => {
    expect(findUnsafePaths(["a:b.md"])[0].kind).toBe("windows-invalid");
    expect(findUnsafePaths(["trail."])[0].kind).toBe("windows-invalid");
    expect(findUnsafePaths(["Cafe\u0301.md"]).some((u) => u.kind === "non-nfc")).toBe(true);
  });
  it("returns nothing for safe paths", () => {
    expect(findUnsafePaths(["notes/A.md", "assets/pic.png"])).toEqual([]);
  });
});
