import { describe, it, expect } from "vitest";
import { probeWriteAccess } from "../../src/r2/probe";
import { FakeR2 } from "../helpers/fake-r2";

describe("probeWriteAccess", () => {
  it("writes then deletes a probe object", async () => {
    const r2 = new FakeR2();
    await probeWriteAccess(r2, "vault");
    expect([...r2.objects.keys()]).toEqual([]);
  });
  it("propagates a write failure", async () => {
    const r2 = new FakeR2();
    (r2 as unknown as { put: () => Promise<never> }).put = async () => {
      throw new Error("AccessDenied");
    };
    await expect(probeWriteAccess(r2, "vault")).rejects.toThrow(/AccessDenied/);
  });
});
