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
  testWriteAccess?(): void;
  disconnect?(): void;
  triggerManualSync?(): void;
  openSetupGuide?(): void;
  destinationHint?(): string | null;
  showStatus?(): void;
}

export function connectionStatusLabel(settings: PluginSettings): string {
  if (!settings.accountId || !settings.bucket || !settings.accessKeyId || !settings.secretAccessKey) {
    return "Not connected";
  }
  if (!settings.verified) return "Configured — press Test connection";
  const prefix = settings.prefix ? ` (prefix ${settings.prefix})` : "";
  return `Connected · ${settings.bucket} @ ${settings.accountId}${prefix}`;
}

/** True when every credential field is filled. */
function hasCredentials(settings: PluginSettings): boolean {
  return Boolean(
    settings.accountId && settings.bucket && settings.accessKeyId && settings.secretAccessKey
  );
}

/** True when a base already exists for a different bucket/prefix. */
export function destinationChangedHint(
  _settings: PluginSettings,
  journalDestination: string | null,
  fingerprint: string
): boolean {
  return journalDestination !== null && journalDestination !== fingerprint;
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

    const connection: SettingDefinitionItem = {
      name: "Connection",
      desc: connectionStatusLabel(s),
      render: (setting) => {
        setting.addButton((button) =>
          button.setButtonText("Test connection").onClick(() => this.host.testConnection?.())
        );
        setting.addButton((button) =>
          button.setButtonText("Test write access").onClick(() => this.host.testWriteAccess?.())
        );
        setting.addButton((button) =>
          button.setButtonText("Setup guide").onClick(() => this.host.openSetupGuide?.())
        );
        if (hasCredentials(s)) {
          setting.addButton((button) =>
            button
              .setButtonText("Disconnect")
              .setDestructive()
              .onClick(() => this.host.disconnect?.())
          );
        }
      },
    };

    const fields: SettingDefinitionItem[] = [
      {
        name: "Account ID",
        desc: "Cloudflare Account ID — R2 overview → Account Details. The endpoint is <account>.r2.cloudflarestorage.com.",
        control: { type: "text", key: "accountId", placeholder: "e.g. 1a2b3c…" },
      },
      {
        name: "Bucket",
        desc: "The R2 bucket that holds this vault.",
        control: { type: "text", key: "bucket" },
      },
      {
        name: "Prefix",
        desc: "Folder inside the bucket reserved for this vault (the S3 prefix). Defaults to the vault name.",
        control: { type: "text", key: "prefix" },
      },
      {
        name: "Access Key ID",
        desc: "From an R2 API token (R2 → Manage API Tokens), not a general Cloudflare API token.",
        control: { type: "text", key: "accessKeyId" },
      },
      {
        name: "Secret Access Key",
        desc: "R2 Secret Access Key (from the same token). Paste the value here; it is stored only on this device and never uploaded.",
        render: (setting) => {
          setting.addText((text) => {
            text.inputEl.type = "password";
            text.setPlaceholder("Paste the Secret Access Key");
            text.setValue(this.settings.secretAccessKey);
            text.onChange((value) => {
              this.settings.secretAccessKey = value.trim();
            });
            text.inputEl.addEventListener("blur", () => void this.host.saveSettings());
            return text;
          });
        },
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
    ];

    const top: SettingDefinitionItem[] = [connection, ...fields];
    const hint = this.host.destinationHint?.();
    if (hint) top.push({ name: "Destination changed", desc: hint });

    return [
      ...top,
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
          { name: "Conflict handling", desc: "When a file changed on two devices, a dialog asks which version to keep. Automatic strategies are planned for a later release." },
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
          {
            name: "Sync status",
            desc: "Show the last sync, the last error, and any skipped files.",
            render: (setting) => {
              setting.addButton((button) =>
                button.setButtonText("Show status").onClick(() => this.host.showStatus?.())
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
