import { describe, it, expect } from "vitest";
import { matchesGlob, isExcluded, defaultExcludePatterns } from "../../src/util/exclude";

describe("exclude", () => {
  it("matches globs where * spans slashes", () => {
    expect(matchesGlob(".obsidian/app.json", ".obsidian/*")).toBe(true);
    expect(matchesGlob("notes/a.md", "notes/*")).toBe(true);
    expect(matchesGlob("other/a.md", "notes/*")).toBe(false);
  });
  it("excludes OS junk, the reserved dir, and the config dir by default", () => {
    const patterns = defaultExcludePatterns(".obsidian", false);
    for (const p of [".DS_Store", "sub/Thumbs.db", ".trash/x", ".r2sync/tomb/a.json", ".obsidian/app.json"])
      expect(isExcluded(p, patterns)).toBe(true);
    expect(isExcluded("notes/a.md", patterns)).toBe(false);
  });
  it("keeps the config dir but drops volatile files when included", () => {
    const patterns = defaultExcludePatterns(".obsidian", true);
    expect(isExcluded(".obsidian/app.json", patterns)).toBe(false);
    expect(isExcluded(".obsidian/workspace.json", patterns)).toBe(true);
    expect(isExcluded(".obsidian/plugins/x/data.json", patterns)).toBe(true);
  });
});
