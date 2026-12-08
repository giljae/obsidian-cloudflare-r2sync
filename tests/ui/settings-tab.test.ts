import { describe, it, expect } from "vitest";
import { CloudflareR2SyncSettingsTab, connectionStatusLabel } from "../../src/ui/settings-tab";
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
  it("reports not connected until every credential is present", () => {
    expect(connectionStatusLabel(DEFAULT_SETTINGS)).toBe("Not connected");
    const s: PluginSettings = {
      ...DEFAULT_SETTINGS,
      accountId: "acct", bucket: "b", accessKeyId: "AK", secretAccessKey: "SK", prefix: "p",
    };
    expect(connectionStatusLabel(s)).toBe("b @ acct (prefix p)");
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
