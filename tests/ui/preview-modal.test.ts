import { describe, it, expect } from "vitest";
import { PreviewModal, summarizePreview } from "../../src/ui/preview-modal";
import type { App } from "obsidian";
import type { PreviewResult } from "../../src/types";

const empty: PreviewResult = {
  uploads: { count: 0, bytes: 0 },
  downloads: { count: 0, bytes: 0 },
  remoteDeletes: [],
  localDeletes: [],
  conflicts: [],
  skipped: [],
};

describe("summarizePreview", () => {
  it("summarizes counts in one line", () => {
    const s = summarizePreview({
      ...empty,
      uploads: { count: 2, bytes: 2048 },
      conflicts: [{ path: "a", mode: "both", ours: "", theirs: "" }],
    });
    expect(s).toMatch(/Upload 2/);
    expect(s).toMatch(/1 conflict/);
  });
});

describe("PreviewModal", () => {
  it("confirms only when the user chooses to", () => {
    let confirmed = 0;
    const modal = new PreviewModal({} as App, empty, () => {
      confirmed += 1;
    });
    modal.confirm();
    expect(confirmed).toBe(1);
  });
});
