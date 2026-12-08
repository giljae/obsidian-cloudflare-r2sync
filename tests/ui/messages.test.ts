import { describe, it, expect } from "vitest";
import { formatMessage } from "../../src/ui/messages";

describe("formatMessage", () => {
  it("replaces named placeholders", () => {
    expect(formatMessage("Upload {count} files to {bucket}", { count: 3, bucket: "notes" })).toBe(
      "Upload 3 files to notes"
    );
  });
  it("leaves unknown placeholders untouched", () => {
    expect(formatMessage("Hi {name}", {})).toBe("Hi {name}");
  });
});
