import { describe, it, expect } from "vitest";
import { vaultNameToPrefix } from "../../src/util/vault-name";

describe("vaultNameToPrefix", () => {
  it("slugifies a vault name", () => {
    expect(vaultNameToPrefix("My Notes")).toBe("my-notes");
    expect(vaultNameToPrefix("Daily/Journal")).toBe("daily-journal");
    expect(vaultNameToPrefix("  spaced  ")).toBe("spaced");
  });
  it("falls back when the name has no usable characters", () => {
    expect(vaultNameToPrefix("***")).toBe("vault");
    expect(vaultNameToPrefix("")).toBe("vault");
  });
});
