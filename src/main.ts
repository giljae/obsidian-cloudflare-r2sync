import { Notice, Plugin, TFile, TFolder } from "obsidian";
import type { TAbstractFile } from "obsidian";
import { DEFAULT_SETTINGS, type ConflictFile, type PluginSettings, type SyncResult, type SyncStatus } from "./types";
import { JOURNAL_FILENAME, PLUGIN_ID, SYNC_DEBOUNCE_MS } from "./constants";
import { R2Client } from "./r2/client";
import { createObsidianRequest } from "./r2/http";
import { classifyR2Error } from "./r2/errors";
import { joinPrefix } from "./r2/endpoint";
import { JournalStore } from "./sync/journal";
import { SyncEngine, type ConflictResolution } from "./sync/engine";
import { SyncQueue } from "./sync/queue";
import { StatusBarItem } from "./ui/status-bar";
import { CloudflareR2SyncSettingsTab } from "./ui/settings-tab";
import { ConflictModal } from "./ui/conflict-modal";
import { defaultExcludePatterns, isExcluded } from "./util/exclude";
import { vaultNameToPrefix } from "./util/vault-name";

export function connectionReady(settings: PluginSettings): boolean {
  return Boolean(
    settings.accountId && settings.bucket && settings.accessKeyId && settings.secretAccessKey
  );
}

export function collectSyncableFiles(files: string[], patterns: string[]): string[] {
  return files.filter((path) => !isExcluded(path, patterns));
}

function newDeviceId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `dev-${Math.random().toString(36).slice(2, 10)}`;
}

export default class CloudflareR2SyncPlugin extends Plugin {
  settings!: PluginSettings;
  private statusBar!: StatusBarItem;
  private ribbonEl!: HTMLElement;
  private engine: SyncEngine | null = null;
  private syncQueue: SyncQueue | null = null;
  private settingsTab: CloudflareR2SyncSettingsTab | null = null;
  private warnedUnsafe = new Set<string>();
  private lastSyncResult: SyncResult = { success: true, conflicts: [], skipped: [] };

  async onload(): Promise<void> {
    await this.loadSettings();

    this.statusBar = new StatusBarItem(this);
    this.statusBar.onClick(() => void this.triggerManualSync());

    this.ribbonEl = this.addRibbonIcon("refresh-cw", "Sync vault now", () =>
      void this.triggerManualSync()
    );
    this.ribbonEl.addClass("cloudflare-r2-sync-ribbon");

    this.settingsTab = new CloudflareR2SyncSettingsTab(this.app, this);
    this.addSettingTab(this.settingsTab);
    this.addCommand({ id: "sync-now", name: "Sync vault now", callback: () => void this.triggerManualSync() });

    this.registerVaultEvents();
    this.registerFocusSync();

    if (connectionReady(this.settings)) this.bootSyncEngine();

    this.app.workspace.onLayoutReady(() => {
      if (this.settings.syncOnStartup) void this.runFullSync();
    });
    this.setStatus("idle");
  }

  onunload(): void {
    this.syncQueue?.stop();
    void this.syncQueue?.flushNow();
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  async loadSettings(): Promise<void> {
    const saved = ((await this.loadData()) ?? {}) as Partial<PluginSettings>;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    if (!this.settings.deviceId) this.settings.deviceId = newDeviceId();
    if (!this.settings.prefix) this.settings.prefix = vaultNameToPrefix(this.app.vault.getName());
    if (!Array.isArray(this.settings.excludePatterns) || this.settings.excludePatterns.length === 0) {
      this.settings.excludePatterns = defaultExcludePatterns(
        this.app.vault.configDir,
        this.settings.includeConfigDir
      );
    }
    await this.saveSettings();
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  /** Re-render the settings tab (called by the tab on structural changes). */
  update(): void {
    this.settingsTab?.update();
  }

  private journalPath(): string {
    return `${this.app.vault.configDir}/plugins/${PLUGIN_ID}/${JOURNAL_FILENAME}`;
  }

  private excludePatterns(): string[] {
    return [
      ...this.settings.excludePatterns,
      `${this.app.vault.configDir}/plugins/${PLUGIN_ID}/data.json`,
      `${this.app.vault.configDir}/plugins/${PLUGIN_ID}/${JOURNAL_FILENAME}`,
    ];
  }

  private syncableFiles(): string[] {
    return collectSyncableFiles(
      this.app.vault.getFiles().map((file) => file.path),
      this.excludePatterns()
    );
  }

  // ── Status ────────────────────────────────────────────────────────────────

  setStatus(status: SyncStatus, detail?: string): void {
    this.statusBar.set(status, detail);
    const active = status === "pulling" || status === "pushing" || status === "connecting";
    this.ribbonEl.toggleClass("is-syncing", active);
    this.ribbonEl.toggleClass("is-error", status === "error");
    this.ribbonEl.toggleClass("is-conflict", status === "conflict");
  }

  // ── Engine ────────────────────────────────────────────────────────────────

  private makeClient(): R2Client {
    return new R2Client(this.makeConfig(), this.makeRequest());
  }

  private makeRequest() {
    if (!globalThis.crypto?.subtle) {
      new Notice("Cloudflare R2 Sync: crypto.subtle is unavailable; sync is disabled on this device.");
    }
    return createObsidianRequest();
  }

  private makeConfig() {
    const s = this.settings;
    return {
      accountId: s.accountId,
      bucket: s.bucket,
      prefix: s.prefix,
      accessKeyId: s.accessKeyId,
      secretAccessKey: s.secretAccessKey,
      region: s.region,
      endpoint: s.endpoint,
      pathStyle: s.pathStyle,
    };
  }

  private bootSyncEngine(): void {
    if (!connectionReady(this.settings)) return;
    this.syncQueue?.stop();

    this.engine = new SyncEngine({
      adapter: this.app.vault.adapter,
      client: this.makeClient(),
      journal: new JournalStore(this.app.vault.adapter, this.journalPath()),
      config: this.makeConfig(),
      deviceId: this.settings.deviceId,
      excludePatterns: this.excludePatterns(),
      maxUploadBytes: this.settings.maxUploadBytes,
      onSkip: (paths) => this.notifySkipped(paths),
    });

    this.syncQueue = new SyncQueue(
      async (changed) => {
        const result = await this.engine!.sync(changed);
        this.lastSyncResult = result;
        if (result.conflicts.length > 0) this.showConflictModal(result.conflicts);
        return result;
      },
      {
        debounceMs: this.settings.syncIntervalMs,
        onStatus: (status, detail) => {
          this.setStatus(status, detail);
          if (status === "idle") {
            this.settings.lastSyncTime = Date.now();
            void this.saveSettings();
          }
        },
      }
    );
    this.restartPeriodicSync();
  }

  restartPeriodicSync(): void {
    if (!this.syncQueue) return;
    this.syncQueue.startPeriodic(this.settings.syncIntervalMinutes * 60_000);
  }

  async testConnection(): Promise<void> {
    try {
      const client = this.makeClient();
      await client.listAll(joinPrefix(this.settings.prefix, ""));
      new Notice(`Connected to ${this.settings.bucket}.`);
    } catch (err) {
      new Notice(`Cloudflare R2 Sync: ${classifyR2Error(err)}`);
    }
  }

  async disconnect(): Promise<void> {
    this.syncQueue?.stop();
    this.syncQueue = null;
    this.engine = null;
    this.settings.accountId = "";
    this.settings.bucket = "";
    this.settings.accessKeyId = "";
    this.settings.secretAccessKey = "";
    await this.saveSettings();
    this.setStatus("idle");
    this.settingsTab?.update();
    new Notice("Disconnected from Cloudflare R2.");
  }

  // ── Sync triggers ─────────────────────────────────────────────────────────

  private registerVaultEvents(): void {
    this.registerEvent(
      this.app.vault.on("modify", (file: TAbstractFile) => {
        if (file instanceof TFile) this.enqueuePath(file.path);
      })
    );
    this.registerEvent(
      this.app.vault.on("create", (file: TAbstractFile) => {
        if (file instanceof TFile) this.enqueuePath(file.path);
      })
    );
    this.registerEvent(this.app.vault.on("delete", (file: TAbstractFile) => this.enqueuePath(file.path)));
    this.registerEvent(
      this.app.vault.on("rename", (file: TAbstractFile, oldPath: string) => {
        this.enqueuePath(oldPath);
        if (file instanceof TFile) this.enqueuePath(file.path);
        else if (file instanceof TFolder) {
          const prefix = `${file.path}/`;
          for (const f of this.app.vault.getFiles()) if (f.path.startsWith(prefix)) this.enqueuePath(f.path);
        }
      })
    );
  }

  private registerFocusSync(): void {
    const onForeground = () => {
      if (this.settings.syncOnFocus) void this.pullRemoteChanges();
    };
    this.registerDomEvent(window, "focus", onForeground);
    this.registerDomEvent(document, "visibilitychange", () => {
      if (!document.hidden) onForeground();
    });
  }

  private enqueuePath(path: string): void {
    if (!this.syncQueue || !this.settings.autoSync) return;
    if (isExcluded(path, this.excludePatterns())) return;
    this.syncQueue.enqueue(path);
  }

  private async runFullSync(): Promise<SyncResult> {
    if (!this.syncQueue) return { success: false, conflicts: [], skipped: [], error: "not connected" };
    for (const path of this.syncableFiles()) this.syncQueue.enqueue(path);
    await this.syncQueue.flushNow();
    return this.lastSyncResult;
  }

  async triggerManualSync(): Promise<void> {
    if (!this.syncQueue) {
      new Notice("Cloudflare R2 Sync: not connected. Open settings to set it up.");
      return;
    }
    await this.runFullSync();
  }

  private async pullRemoteChanges(): Promise<void> {
    if (!this.engine || !this.syncQueue) return;
    this.setStatus("pulling");
    try {
      const result = await this.syncQueue.runExclusive(() => this.engine!.pull());
      if (result.conflicts.length > 0) {
        this.setStatus("conflict");
        this.showConflictModal(result.conflicts);
      } else {
        this.setStatus(result.success ? "idle" : "error", result.error);
      }
    } catch (err) {
      this.setStatus("error", err instanceof Error ? err.message : String(err));
    }
  }

  private showConflictModal(conflicts: ConflictFile[]): void {
    new ConflictModal(this.app, conflicts, async (path, choice) => {
      if (!this.engine) return;
      const remaining = await this.engine.resolveConflict(path, { kind: choice } as ConflictResolution);
      if (remaining === 0) {
        this.settings.lastSyncTime = Date.now();
        await this.saveSettings();
        this.setStatus("idle");
      }
    }).open();
  }

  private notifySkipped(paths: string[]): void {
    const fresh = paths.filter((p) => !this.warnedUnsafe.has(p));
    if (fresh.length === 0) return;
    for (const p of fresh) this.warnedUnsafe.add(p);
    new Notice(`Cloudflare R2 Sync: skipped ${fresh.length} path(s): ${fresh.slice(0, 5).join(", ")}`);
  }
}
