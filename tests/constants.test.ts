import { describe, it, expect } from "vitest";
import { PLUGIN_ID, r2Endpoint, DEFAULT_MAX_UPLOAD_BYTES } from "../src/constants";
import { DEFAULT_SETTINGS } from "../src/types";

describe("constants", () => {
  it("has the confirmed id and endpoint", () => {
    expect(PLUGIN_ID).toBe("cloudflare-vault-sync");
    expect(r2Endpoint("abc123")).toBe("https://abc123.r2.cloudflarestorage.com");
  });
  it("ships the spec defaults", () => {
    expect(DEFAULT_SETTINGS.conflictStrategy).toBe("ask");
    expect(DEFAULT_SETTINGS.syncIntervalMs).toBe(3000);
    expect(DEFAULT_SETTINGS.syncIntervalMinutes).toBe(5);
    expect(DEFAULT_MAX_UPLOAD_BYTES).toBe(256 * 1024 * 1024);
    expect(DEFAULT_SETTINGS.region).toBe("auto");
  });
});
