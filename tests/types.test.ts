import { describe, it, expect } from "vitest";
import { DEFAULT_SETTINGS } from "../src/types";

describe("DEFAULT_SETTINGS additions", () => {
  it("adds the product-hardening fields with safe defaults", () => {
    expect(DEFAULT_SETTINGS.lastError).toBe("");
    expect(DEFAULT_SETTINGS.lastErrorAt).toBe(0);
    expect(DEFAULT_SETTINGS.setupGuideSeen).toBe(false);
    expect(DEFAULT_SETTINGS.verified).toBe(false);
  });
});
