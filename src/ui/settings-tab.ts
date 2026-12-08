import { PluginSettingTab } from "obsidian";
import type { App, Plugin, SettingDefinitionItem } from "obsidian";
import { configExcludePatterns } from "../util/exclude";
import type { PluginSettings } from "../types";

/** What the settings tab needs from the plugin. */
export interface SettingsTabHost {
  app: App;
  settings: PluginSettings;
  saveSettings(): Promise<void>;
  restartPeriodicSync(): void;
  update(): void;
  testConnection?(): void;
  disconnect?(): void;
  triggerManualSync?(): void;
}

export function connectionStatusLabel(settings: PluginSettings): string {
  if (!settings.accountId || !settings.bucket || !settings.accessKeyId || !settings.secretAccessKey) {
    return "Not connected";
  }
  const prefix = settings.prefix ? ` (prefix ${settings.prefix})` : "";
  return `${settings.bucket} @ ${settings.accountId}${prefix}`;
}

export class CloudflareR2SyncSettingsTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly host: SettingsTabHost
  ) {
    super(app, host as unknown as Plugin);
  }

  private get settings(): PluginSettings {
    return this.host.settings;
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const s = this.settings;
    const connected =
      Boolean(s.accountId) && Boolean(s.bucket) && Boolean(s.accessKeyId) && Boolean(s.secretAccessKey);

    const account: SettingDefinitionItem[] = connected
      ? [
          { name: "Connected", desc: connectionStatusLabel(s) },
          {
            name: "Test connection",
            desc: "Confirm this device can list the bucket.",
            render: (setting) => {
              setting.addButton((button) =>
                button.setButtonText("Test connection").onClick(() => this.host.testConnection?.())
              );
            },
          },
          {
            name: "Disconnect",
            desc: "Forget the credentials on this device and stop syncing.",
            render: (setting) => {
              setting.addButton((button) =>
                button
                  .setButtonText("Disconnect")
                  .setDestructive()
                  .onClick(() => this.host.disconnect?.())
              );
            },
          },
        ]
      : [
          {
            name: "Account ID",
            desc: "Cloudflare account id; the endpoint is <account>.r2.cloudflarestorage.com.",
            control: { type: "text", key: "accountId", placeholder: "e.g. 1a2b3c…" },
          },
          {
            name: "Bucket",
            desc: "The R2 bucket that holds this vault.",
            control: { type: "text", key: "bucket" },
          },
          {
            name: "Prefix",
            desc: "Folder inside the bucket reserved for this vault. Defaults to the vault name.",
            control: { type: "text", key: "prefix" },
          },
          {
            name: "Access Key ID",
            desc: "From an R2 API token with Object Read & Write.",
            control: { type: "text", key: "accessKeyId" },
          },
          {
            name: "Secret Access Key",
            desc: "Stored only on this device; never uploaded.",
            control: { type: "secret", key: "secretAccessKey" },
          },
          {
            name: "Region",
            desc: 'Use "auto" for R2.',
            control: { type: "text", key: "region" },
          },
          {
            name: "Endpoint override (advanced)",
            desc: "For other S3-compatible servers; leave empty for R2.",
            control: { type: "text", key: "endpoint" },
          },
          {
            name: "Path-style access (advanced)",
            desc: "Required by some S3-compatible servers such as MinIO.",
            control: { type: "toggle", key: "pathStyle" },
          },
          {
            name: "Test connection",
            desc: "Confirm this device can reach the bucket before syncing.",
            render: (setting) => {
              setting.addButton((button) =>
                button.setButtonText("Test connection").onClick(() => this.host.testConnection?.())
              );
            },
          },
        ];

    return [
      ...account,
      {
        type: "group",
        heading: "Sync schedule",
        items: [
          { name: "Auto-sync on change", desc: "Sync shortly after you edit a file.", control: { type: "toggle", key: "autoSync" } },
          { name: "Sync on startup", desc: "Run a full sync when Obsidian opens.", control: { type: "toggle", key: "syncOnStartup" } },
          { name: "Sync debounce (ms)", desc: "Wait this long after the last edit before syncing.", control: { type: "slider", key: "syncIntervalMs", min: 1000, max: 10000, step: 500 } },
          { name: "Periodic sync (minutes)", desc: "Run a full sync this often. 0 disables it.", control: { type: "slider", key: "syncIntervalMinutes", min: 0, max: 60, step: 1 } },
          { name: "Sync on focus", desc: "Pull remote changes when the window regains focus.", control: { type: "toggle", key: "syncOnFocus" } },
        ],
      },
      {
        type: "group",
        heading: "What to sync",
        items: [
          { name: "Excluded patterns", desc: "One glob per line. These paths are never synced.", control: { type: "textarea", key: "excludePatterns", rows: 4 } },
          { name: "Include Obsidian config", desc: "Also sync the config folder (device-specific; off by default).", control: { type: "toggle", key: "includeConfigDir" } },
          { name: "Max upload size (MiB)", desc: "Files larger than this are skipped with a warning.", control: { type: "slider", key: "maxUploadBytes", min: 16, max: 4096, step: 16 } },
          { name: "Conflicts", desc: "How to resolve a file changed on two devices.", control: { type: "dropdown", key: "conflictStrategy", options: { ask: "Ask me", "keep-both": "Keep both", "newer-wins": "Keep newer", "local-wins": "Keep this device", "remote-wins": "Keep remote" } } },
        ],
      },
      {
        type: "group",
        heading: "Run a sync",
        items: [
          {
            name: "Sync now",
            desc: "Push local changes and pull remote changes immediately.",
            render: (setting) => {
              setting.addButton((button) =>
                button.setButtonText("Sync now").onClick(() => this.host.triggerManualSync?.())
              );
            },
          },
        ],
      },
    ];
  }

  getControlValue(key: string): unknown {
    const value = (this.settings as unknown as Record<string, unknown>)[key];
    if (key === "excludePatterns") return (value as string[]).join("\n");
    if (key === "maxUploadBytes") return Math.round((value as number) / (1024 * 1024));
    return value;
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const mutable = this.settings as unknown as Record<string, unknown>;

    if (key === "excludePatterns") {
      mutable[key] = String(value)
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    } else if (key === "includeConfigDir") {
      const wasIncluding = this.settings.includeConfigDir;
      const nowIncluding = Boolean(value);
      mutable[key] = nowIncluding;
      if (wasIncluding !== nowIncluding) {
        const configDir = this.app.vault.configDir;
        const previous = new Set(configExcludePatterns(configDir, wasIncluding));
        const kept = this.settings.excludePatterns.filter((p) => !previous.has(p));
        this.settings.excludePatterns = [
          ...configExcludePatterns(configDir, nowIncluding),
          ...kept,
        ];
      }
    } else if (key === "maxUploadBytes") {
      mutable[key] = Math.max(16, Number(value)) * 1024 * 1024;
    } else {
      mutable[key] = value;
    }

    await this.host.saveSettings();
    if (key === "syncIntervalMinutes") this.host.restartPeriodicSync();
    if (key === "includeConfigDir") this.host.update();
  }
}
