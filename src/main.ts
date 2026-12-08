import { Notice, Plugin, TFile, TFolder } from "obsidian";
import type { TAbstractFile } from "obsidian";
import { DEFAULT_SETTINGS, type ConflictFile, type Journal, type PluginSettings, type SkipInfo, type SyncResult, type SyncStatus } from "./types";
import { JOURNAL_FILENAME, PLUGIN_ID } from "./constants";
import { R2Client } from "./r2/client";
import { createObsidianRequest } from "./r2/http";
import { classifyR2Error } from "./r2/errors";
import { probeWriteAccess } from "./r2/probe";
import { joinPrefix } from "./r2/endpoint";
import { JournalStore, destinationFingerprint } from "./sync/journal";
import { SyncEngine, type ConflictResolution } from "./sync/engine";
import { SyncQueue } from "./sync/queue";
import { StatusBarItem } from "./ui/status-bar";
import { CloudflareR2SyncSettingsTab, destinationChangedHint } from "./ui/settings-tab";
import { ConflictModal } from "./ui/conflict-modal";
import { SetupGuideModal } from "./ui/setup-guide-modal";
import { PreviewModal } from "./ui/preview-modal";
import { StatusModal } from "./ui/status-modal";
import { defaultExcludePatterns, isExcluded } from "./util/exclude";
import { vaultNameToPrefix } from "./util/vault-name";
import { InFlight } from "./util/in-flight";

export function connectionReady(settings: PluginSettings): boolean {
  return Boolean(
    settings.accountId && settings.bucket && settings.accessKeyId && settings.secretAccessKey
  );
}

export function collectSyncableFiles(files: string[], patterns: string[]): string[] {
  return files.filter((path) => !isExcluded(path, patterns));
}

/** Show the setup guide only when nothing has been configured yet. */
export function shouldShowSetupGuide(settings: PluginSettings): boolean {
  return !settings.setupGuideSeen && !connectionReady(settings);
}

/** The first sync against a destination has no base yet. */
export function isFirstSync(journal: Journal | null): boolean {
  return journal === null || Object.keys(journal.files).length === 0;
}

/**
 * Resolve a stored secret. Obsidian's declarative `secret` setting stores the
 * secret's id, not its value; the value lives in `app.secretStorage`. Fall back
 * to the raw string so a plain stored value still works.
 */
export function resolveSecret(stored: string, lookup: (id: string) => string | null): string {
  return lookup(stored) ?? stored;
}

/** A signature of the connection fields; the engine is rebuilt when it changes. */
export function engineSignature(settings: PluginSettings): string {
  return [
    settings.accountId,
    settings.bucket,
    settings.prefix,
    settings.accessKeyId,
    settings.secretAccessKey,
    settings.region,
    settings.endpoint,
    settings.pathStyle,
  ].join("|");
}

function newDeviceId(): string {
  const uuid = window.crypto?.randomUUID?.();
  return uuid ?? `dev-${Math.random().toString(36).slice(2, 10)}`;
}

export default class CloudflareR2SyncPlugin extends Plugin {
  settings!: PluginSettings;
  private statusBar!: StatusBarItem;
  private ribbonEl!: HTMLElement;
  private engine: SyncEngine | null = null;
  private syncQueue: SyncQueue | null = null;
  private settingsTab: CloudflareR2SyncSettingsTab | null = null;
  private journalStore: JournalStore | null = null;
  private journalDestination: string | null = null;
  private destinationFp: string | null = null;
  private warnedUnsafe = new Set<string>();
  private lastSkipped: SkipInfo[] = [];
  private bootedSignature = "";
  private ready = false;
  private readonly manualRun = new InFlight<SyncResult>();
  private lastSyncResult: SyncResult = { success: true, conflicts: [], skipped: [] };

  async onload(): Promise<void> {
    await this.loadSettings();

    this.statusBar = new StatusBarItem(this);
    this.statusBar.onClick(() => void this.triggerManualSync());

    this.ribbonEl = this.addRibbonIcon("cloud", "Cloudflare R2 Vault Sync: sync now", () =>
      void this.triggerManualSync()
    );
    this.ribbonEl.addClass("cloudflare-vault-sync-ribbon");

    this.settingsTab = new CloudflareR2SyncSettingsTab(this.app, this);
    this.addSettingTab(this.settingsTab);
    this.addCommand({ id: "sync-now", name: "Sync vault now", callback: () => void this.triggerManualSync() });
    this.addCommand({ id: "sync-status", name: "Show sync status", callback: () => this.showStatus() });
    this.addCommand({ id: "test-write", name: "Test write access", callback: () => void this.testWriteAccess() });

    this.registerVaultEvents();
    this.registerFocusSync();

    if (shouldShowSetupGuide(this.settings)) {
      this.settings.setupGuideSeen = true;
      await this.saveSettings();
      new SetupGuideModal(this.app).open();
    }

    this.ready = true;
    this.ensureEngine();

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
    this.ensureEngine();
  }

  /** Rebuild the sync engine when the connection settings changed. */
  private ensureEngine(): void {
    if (!this.ready || !connectionReady(this.settings)) return;
    if (this.engine && this.bootedSignature === engineSignature(this.settings)) return;
    this.bootSyncEngine();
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
    return new R2Client(this.makeConfig(), createObsidianRequest());
  }

  private makeConfig() {
    const s = this.settings;
    const secretAccessKey = resolveSecret(
      s.secretAccessKey,
      (id) => this.app.secretStorage?.getSecret(id) ?? null
    );
    return {
      accountId: s.accountId,
      bucket: s.bucket,
      prefix: s.prefix,
      accessKeyId: s.accessKeyId,
      secretAccessKey,
      region: s.region,
      endpoint: s.endpoint,
      pathStyle: s.pathStyle,
    };
  }

  private bootSyncEngine(): void {
    if (!connectionReady(this.settings)) return;
    this.syncQueue?.stop();

    this.journalStore = new JournalStore(this.app.vault.adapter, this.journalPath());
    this.engine = new SyncEngine({
      adapter: this.app.vault.adapter,
      client: this.makeClient(),
      journal: this.journalStore,
      config: this.makeConfig(),
      deviceId: this.settings.deviceId,
      excludePatterns: this.excludePatterns(),
      maxUploadBytes: this.settings.maxUploadBytes,
      onSkip: (skips) => this.notifySkipped(skips),
      onProgress: (done, total) => {
        if (total > 0) this.setStatus("pushing", `Syncing ${done}/${total}`);
      },
    });

    this.syncQueue = new SyncQueue(
      async (changed) => {
        const result = await this.engine!.sync(changed);
        this.lastSyncResult = result;
        this.lastSkipped = result.skipped;
        if (result.conflicts.length > 0) this.showConflictModal(result.conflicts);
        return result;
      },
      {
        debounceMs: this.settings.syncIntervalMs,
        onStatus: (status, detail) => {
          this.setStatus(status, detail);
          if (status === "idle") {
            this.settings.lastSyncTime = Date.now();
            this.settings.lastError = "";
            this.settings.lastErrorAt = 0;
            this.settings.verified = true;
            void this.saveSettings();
            void this.refreshDestinationState();
          } else if (status === "error") {
            this.settings.lastError = detail ?? "Sync failed";
            this.settings.lastErrorAt = Date.now();
            this.settings.verified = false;
            void this.saveSettings();
          }
        },
      }
    );
    this.restartPeriodicSync();
    this.bootedSignature = engineSignature(this.settings);
    void this.refreshDestinationState();
  }

  private async refreshDestinationState(): Promise<void> {
    this.journalDestination = (await this.journalStore?.load())?.destination ?? null;
    this.destinationFp = await destinationFingerprint(this.makeConfig());
    this.settingsTab?.update();
  }

  /** A warning shown in settings when the bucket/prefix changed since the base. */
  destinationHint(): string | null {
    if (!this.destinationFp) return null;
    return destinationChangedHint(this.settings, this.journalDestination, this.destinationFp)
      ? "This bucket or prefix differs from your last sync; the next sync starts a fresh base. Nothing is overwritten."
      : null;
  }

  showStatus(): void {
    new StatusModal(this.app, this.settings, this.lastSkipped, () => void this.triggerManualSync()).open();
  }

  restartPeriodicSync(): void {
    if (!this.syncQueue) return;
    this.syncQueue.startPeriodic(this.settings.syncIntervalMinutes * 60_000);
  }

  async testConnection(): Promise<void> {
    try {
      const client = this.makeClient();
      await client.listAll(joinPrefix(this.settings.prefix, ""));
      this.settings.verified = true;
      new Notice(`Connected to ${this.settings.bucket}.`);
    } catch (err) {
      this.settings.verified = false;
      new Notice(`Cloudflare R2 Vault Sync: ${classifyR2Error(err)}`);
    }
    await this.saveSettings();
    this.settingsTab?.update();
  }

  async testWriteAccess(): Promise<void> {
    try {
      await probeWriteAccess(this.makeClient(), this.settings.prefix);
      new Notice("Cloudflare R2 Vault Sync: write access OK.");
    } catch (err) {
      new Notice(`Cloudflare R2 Vault Sync: write failed — ${classifyR2Error(err)}`);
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
    this.settings.verified = false;
    this.bootedSignature = "";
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

  private runFullSync(): Promise<SyncResult> {
    return this.manualRun.run(() => this.runFullSyncInner());
  }

  private async runFullSyncInner(): Promise<SyncResult> {
    if (!this.syncQueue || !this.engine) {
      return { success: false, conflicts: [], skipped: [], error: "not connected" };
    }
    // Feedback while the (possibly slow) first classification runs.
    this.setStatus("pulling", "Checking…");
    if (!(await this.confirmFirstSync())) {
      this.setStatus("idle");
      return { success: false, conflicts: [], skipped: [], error: "cancelled" };
    }
    for (const path of this.syncableFiles()) this.syncQueue.enqueue(path);
    await this.syncQueue.flushNow();
    return this.lastSyncResult;
  }

  /** On the first sync, let the user see and confirm what will happen. */
  private async confirmFirstSync(): Promise<boolean> {
    if (!this.engine) return true;
    const journal = (await this.journalStore?.load()) ?? null;
    if (!isFirstSync(journal)) {
      return true;
    }
    const preview = await this.withTimeout(this.engine.preview(), 120_000, "preview");
    if (!preview || preview.error) {
      if (!preview) new Notice("Cloudflare R2 Vault Sync: the preview timed out. Check your connection and try again.");
      else new Notice(`Cloudflare R2 Vault Sync: ${preview.error}`);
      return false;
    }
    return new Promise<boolean>((resolve) => {
      let confirmed = false;
      const modal = new PreviewModal(this.app, preview, () => {
        confirmed = true;
      });
      modal.onClose = () => resolve(confirmed);
      modal.open();
    });
  }

  openSetupGuide(): void {
    new SetupGuideModal(this.app).open();
  }

  async triggerManualSync(): Promise<void> {
    try {
      this.ensureEngine();
      if (!this.syncQueue) {
        new Notice("Cloudflare R2 Vault Sync: not connected. Open settings to set it up.");
        return;
      }
      await this.runFullSync();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      new Notice(`Cloudflare R2 Vault Sync: ${message}`);
    }
  }


  /** Resolve with the value, or null after `ms` (so a hung call cannot stick). */
  private withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T | null> {
    return new Promise<T | null>((resolve) => {
      const timer = window.setTimeout(() => {
        resolve(null);
      }, ms);
      promise.then(
        (value) => {
          window.clearTimeout(timer);
          resolve(value);
        },
        (err) => {
          window.clearTimeout(timer);
          resolve(null);
        }
      );
    });
  }

  private async pullRemoteChanges(): Promise<void> {
    this.ensureEngine();
    const engine = this.engine;
    if (!engine || !this.syncQueue) return;
    this.setStatus("pulling");
    try {
      const result = await this.syncQueue.runExclusive(() => engine.pull());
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

  private notifySkipped(skips: SkipInfo[]): void {
    const fresh = skips.filter((s) => !this.warnedUnsafe.has(s.path));
    if (fresh.length === 0) return;
    for (const s of fresh) this.warnedUnsafe.add(s.path);
    const names = fresh.slice(0, 5).map((s) => s.path).join(", ");
    new Notice(`Cloudflare R2 Vault Sync: skipped ${fresh.length} path(s): ${names}`);
  }
}
