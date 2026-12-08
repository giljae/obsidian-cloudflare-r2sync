import { describe, it, expect } from "vitest";
import { ConflictModal, conflictChoices } from "../../src/ui/conflict-modal";
import type { App } from "obsidian";
import type { ConflictFile } from "../../src/types";

const conflicts: ConflictFile[] = [
  { path: "a.md", mode: "both", ours: "x", theirs: "y" },
  { path: "b.md", mode: "local-only", ours: "x", theirs: "" },
];

describe("conflictChoices", () => {
  it("offers three choices for a two-sided conflict", () => {
    expect(conflictChoices("both").map((c) => c.choice)).toEqual(["local", "remote", "keep-both"]);
  });
  it("offers two choices when one side is gone", () => {
    expect(conflictChoices("local-only").map((c) => c.choice)).toEqual(["local", "remote"]);
    expect(conflictChoices("remote-only").map((c) => c.choice)).toEqual(["remote", "local"]);
  });
});

describe("ConflictModal", () => {
  it("resolves each conflict in turn and closes after the last", async () => {
    const calls: [string, string][] = [];
    let closed = false;
    const modal = new ConflictModal({} as App, conflicts, async (path, choice) => {
      calls.push([path, choice]);
    });
    modal.onClose = () => {
      closed = true;
    };
    expect(modal.current()!.path).toBe("a.md");
    await modal.choose("keep-both");
    expect(calls).toEqual([["a.md", "keep-both"]]);
    expect(modal.current()!.path).toBe("b.md");
    expect(modal.choices().map((c) => c.choice)).toEqual(["local", "remote"]);
    await modal.choose("local");
    expect(calls[1]).toEqual(["b.md", "local"]);
    expect(closed).toBe(true);
  });
});
