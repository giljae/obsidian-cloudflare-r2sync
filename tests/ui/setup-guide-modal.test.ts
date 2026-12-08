import { describe, it, expect } from "vitest";
import { SETUP_STEPS } from "../../src/ui/setup-guide-modal";

describe("SETUP_STEPS", () => {
  it("has four steps covering bucket, token, keys, and connect", () => {
    expect(SETUP_STEPS).toHaveLength(4);
    expect(SETUP_STEPS[1].body).toMatch(/Object Read & Write/);
    expect(SETUP_STEPS[1].body).toMatch(/Account API token/);
  });
});
