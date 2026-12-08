import { App, Modal } from "obsidian";
import type { PluginSettings, SkipInfo } from "../types";

/** The human-readable lines the status dialog shows. */
export function statusLines(settings: PluginSettings, skips: SkipInfo[]): string[] {
  const lines: string[] = [];
  lines.push(
    settings.lastSyncTime
      ? `Last sync: ${new Date(settings.lastSyncTime).toLocaleString()}`
      : "Last sync: never"
  );
  lines.push(settings.lastError ? `Last error: ${settings.lastError}` : "No errors recorded.");
  if (skips.length > 0) {
    lines.push("Skipped files:");
    for (const skip of skips) lines.push(`${skip.path} — ${skip.reason}`);
  }
  return lines;
}

/** A lasting view of the last sync, the last error, and skipped files. */
export class StatusModal extends Modal {
  constructor(
    app: App,
    private readonly settings: PluginSettings,
    private readonly skips: SkipInfo[],
    private readonly onRetry: () => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "Cloudflare R2 Vault Sync — status" });
    for (const line of statusLines(this.settings, this.skips)) {
      contentEl.createEl("p", { text: line });
    }
    const buttons = contentEl.createDiv({ cls: "cloudflare-vault-sync-conflict-buttons" });
    const retry = buttons.createEl("button", { text: "Retry", cls: "mod-cta" });
    retry.addEventListener("click", () => {
      this.close();
      this.onRetry();
    });
  }
}
