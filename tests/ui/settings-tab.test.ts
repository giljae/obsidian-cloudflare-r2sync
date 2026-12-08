import { describe, it, expect } from "vitest";
import {
  CloudflareR2SyncSettingsTab,
  connectionStatusLabel,
  destinationChangedHint,
} from "../../src/ui/settings-tab";
import type { SettingDefinitionItem } from "obsidian";
import { DEFAULT_SETTINGS, type PluginSettings } from "../../src/types";
import type { App } from "obsidian";

function makeHost(settings: PluginSettings) {
  const saved: PluginSettings[] = [];
  let restarts = 0;
  return {
    app: {} as App,
    settings,
    saved,
    get restarts() {
      return restarts;
    },
    async saveSettings() {
      saved.push({ ...settings });
    },
    restartPeriodicSync() {
      restarts += 1;
    },
    update() {},
  };
}

describe("connectionStatusLabel", () => {
  it("distinguishes not connected, configured, and connected", () => {
    expect(connectionStatusLabel(DEFAULT_SETTINGS)).toBe("Not connected");
    const filled: PluginSettings = {
      ...DEFAULT_SETTINGS,
      accountId: "acct", bucket: "b", accessKeyId: "AK", secretAccessKey: "SK", prefix: "p",
    };
    expect(connectionStatusLabel(filled)).toBe("Configured — press Test connection");
    expect(connectionStatusLabel({ ...filled, verified: true })).toBe("Connected · b @ acct (prefix p)");
  });
});

describe("CloudflareR2SyncSettingsTab", () => {
  it("splits exclude patterns and saves", async () => {
    const settings: PluginSettings = { ...DEFAULT_SETTINGS, excludePatterns: [] };
    const host = makeHost(settings);
    const tab = new CloudflareR2SyncSettingsTab(host.app, host);
    await tab.setControlValue("excludePatterns", "a\nb\n\n");
    expect(host.settings.excludePatterns).toEqual(["a", "b"]);
    expect(host.saved).toHaveLength(1);
  });
  it("saves the periodic interval and restarts the timer", async () => {
    const settings: PluginSettings = { ...DEFAULT_SETTINGS };
    const host = makeHost(settings);
    const tab = new CloudflareR2SyncSettingsTab(host.app, host);
    await tab.setControlValue("syncIntervalMinutes", 10);
    expect(host.settings.syncIntervalMinutes).toBe(10);
    expect(host.restarts).toBe(1);
  });
});

function collectControlKeys(items: SettingDefinitionItem[]): string[] {
  const keys: string[] = [];
  for (const item of items) {
    const anyItem = item as { control?: { key?: string }; items?: SettingDefinitionItem[] };
    if (anyItem.control?.key) keys.push(anyItem.control.key);
    if (anyItem.items) keys.push(...collectControlKeys(anyItem.items));
  }
  return keys;
}

describe("CloudflareR2SyncSettingsTab — always editable", () => {
  it("shows the credential fields even when connected", () => {
    const settings: PluginSettings = {
      ...DEFAULT_SETTINGS,
      accountId: "a",
      bucket: "b",
      accessKeyId: "k",
      secretAccessKey: "s",
    };
    const tab = new CloudflareR2SyncSettingsTab({} as App, makeHost(settings));
    const defs = tab.getSettingDefinitions();
    const keys = collectControlKeys(defs);
    expect(keys).toContain("accountId");
    expect(keys).toContain("accessKeyId");
    // The Secret Access Key is a masked text field, not a secret-store control.
    expect(keys).not.toContain("secretAccessKey");
    expect(defs.some((d) => (d as { name?: string }).name === "Secret Access Key")).toBe(true);
  });
});

describe("destinationChangedHint", () => {
  it("warns only when a base exists for a different destination", () => {
    const settings: PluginSettings = { ...DEFAULT_SETTINGS, bucket: "new" };
    expect(destinationChangedHint(settings, "old-fp", "new-fp")).toBe(true);
    expect(destinationChangedHint(settings, null, "new-fp")).toBe(false);
    expect(destinationChangedHint(settings, "same", "same")).toBe(false);
  });
});
