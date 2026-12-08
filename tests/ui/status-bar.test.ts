import { describe, it, expect } from "vitest";
import { StatusBarItem } from "../../src/ui/status-bar";
import { FakeElement } from "../mocks/obsidian";
import type { Plugin } from "obsidian";

function makeItem() {
  const el = new FakeElement();
  const plugin = { addStatusBarItem: () => el } as unknown as Plugin;
  return { item: new StatusBarItem(plugin), el };
}

describe("StatusBarItem", () => {
  it("shows the idle label", () => {
    const { item, el } = makeItem();
    item.set("idle");
    expect(el.text).toBe("✓ Up to date");
    expect(el.classes.has("cloudflare-vault-sync-status")).toBe(true);
  });
  it("flags conflict and error states", () => {
    const { item, el } = makeItem();
    item.set("conflict");
    expect(el.classes.has("is-conflict")).toBe(true);
    expect(el.text).toContain("review");
    item.set("error");
    expect(el.classes.has("is-error")).toBe(true);
    expect(el.classes.has("is-conflict")).toBe(false);
  });
});
