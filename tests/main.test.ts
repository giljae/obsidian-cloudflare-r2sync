import { describe, it, expect } from "vitest";
import { connectionReady, collectSyncableFiles } from "../src/main";
import { DEFAULT_SETTINGS } from "../src/types";

describe("connectionReady", () => {
  it("requires every credential", () => {
    expect(connectionReady(DEFAULT_SETTINGS)).toBe(false);
    expect(connectionReady({ ...DEFAULT_SETTINGS, accountId: "a", bucket: "b", accessKeyId: "k" })).toBe(false);
    expect(
      connectionReady({ ...DEFAULT_SETTINGS, accountId: "a", bucket: "b", accessKeyId: "k", secretAccessKey: "s" })
    ).toBe(true);
  });
});

describe("collectSyncableFiles", () => {
  it("filters excluded paths", () => {
    expect(collectSyncableFiles(["a.md", ".obsidian/app.json"], [".obsidian/*"])).toEqual(["a.md"]);
  });
});
