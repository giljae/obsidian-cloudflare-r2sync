import { describe, it, expect } from "vitest";
import { connectionReady, collectSyncableFiles, shouldShowSetupGuide, isFirstSync, resolveSecret, engineSignature } from "../src/main";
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

describe("shouldShowSetupGuide", () => {
  it("shows the guide only on the first run without credentials", () => {
    expect(shouldShowSetupGuide({ ...DEFAULT_SETTINGS, setupGuideSeen: false })).toBe(true);
    expect(shouldShowSetupGuide({ ...DEFAULT_SETTINGS, setupGuideSeen: true })).toBe(false);
    expect(
      shouldShowSetupGuide({ ...DEFAULT_SETTINGS, accountId: "a", bucket: "b", accessKeyId: "k", secretAccessKey: "s" })
    ).toBe(false);
  });
});

describe("isFirstSync", () => {
  it("recognises the first sync", () => {
    expect(isFirstSync(null)).toBe(true);
    expect(isFirstSync({ version: 1, destination: "d", files: {}, conflicts: {} })).toBe(true);
    expect(
      isFirstSync({
        version: 1,
        destination: "d",
        files: { "a.md": { fp: "x", etag: "e", size: 1, mtime: 2, device: "d", syncedAt: 3 } },
        conflicts: {},
      })
    ).toBe(false);
  });
});

describe("resolveSecret", () => {
  it("prefers the secret-store value and falls back to the raw string", () => {
    expect(resolveSecret("my-id", (id) => (id === "my-id" ? "the-value" : null))).toBe("the-value");
    expect(resolveSecret("raw-value", () => null)).toBe("raw-value");
  });
});

describe("engineSignature", () => {
  it("changes when any connection field changes", () => {
    const a = engineSignature(DEFAULT_SETTINGS);
    expect(engineSignature({ ...DEFAULT_SETTINGS })).toBe(a);
    expect(engineSignature({ ...DEFAULT_SETTINGS, secretAccessKey: "x" })).not.toBe(a);
    expect(engineSignature({ ...DEFAULT_SETTINGS, bucket: "b" })).not.toBe(a);
    expect(engineSignature({ ...DEFAULT_SETTINGS, prefix: "p" })).not.toBe(a);
  });
});
