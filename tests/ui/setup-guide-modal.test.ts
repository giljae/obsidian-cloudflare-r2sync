import { describe, it, expect } from "vitest";
import { SETUP_STEPS } from "../../src/ui/setup-guide-modal";

describe("SETUP_STEPS", () => {
  it("has four steps covering bucket, token, keys, and connect", () => {
    expect(SETUP_STEPS).toHaveLength(4);
    expect(SETUP_STEPS[1].body).toMatch(/Object Read & Write/);
    expect(SETUP_STEPS[1].body).toMatch(/Account API token/);
  });
});

describe("SETUP_STEPS — Cloudflare wording", () => {
  it("names the R2 token flow and warns about Cloudflare API tokens", () => {
    expect(SETUP_STEPS[1].body).toMatch(/Manage API Tokens/);
    expect(SETUP_STEPS.some((s) => /general Cloudflare API token/i.test(s.body))).toBe(true);
  });
});

describe("SETUP_STEPS — secret dialog guidance", () => {
  it("tells the user the secret dialog ID can be any name", () => {
    expect(SETUP_STEPS.some((s) => /any name/i.test(s.body))).toBe(true);
  });
});
