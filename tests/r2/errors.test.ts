import { describe, it, expect } from "vitest";
import { R2Error, isPreconditionFailed, isNotFound, classifyR2Error } from "../../src/r2/errors";

describe("r2 errors", () => {
  it("classifies status codes", () => {
    expect(isPreconditionFailed(new R2Error("x", 412, "PreconditionFailed"))).toBe(true);
    expect(isNotFound(new R2Error("x", 404, "NoSuchKey"))).toBe(true);
    expect(classifyR2Error(new R2Error("bad key", 403, "SignatureDoesNotMatch"))).toMatch(/credential|key|signature/i);
  });
});
