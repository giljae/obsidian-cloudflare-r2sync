import { describe, it, expect } from "vitest";
import { statusLines } from "../../src/ui/status-modal";
import { DEFAULT_SETTINGS } from "../../src/types";

describe("statusLines", () => {
  it("reports the last error and skipped reasons", () => {
    const s = {
      ...DEFAULT_SETTINGS,
      lastError: "Access denied — the R2 API token may lack Object Read & Write.",
      lastErrorAt: 1000,
    };
    const lines = statusLines(s, [{ path: "a:b.md", reason: "illegal character" }]);
    expect(lines.join("\n")).toMatch(/Access denied/);
    expect(lines.join("\n")).toMatch(/a:b\.md — illegal character/);
  });
  it("says so when there is nothing to report", () => {
    expect(statusLines(DEFAULT_SETTINGS, []).join("\n")).toMatch(/No errors/i);
  });
});
