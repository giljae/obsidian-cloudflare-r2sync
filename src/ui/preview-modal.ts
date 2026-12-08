import { App, Modal } from "obsidian";
import type { PreviewResult } from "../types";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/** A one-line summary of what a sync would do. */
export function summarizePreview(preview: PreviewResult): string {
  const parts = [
    `Upload ${preview.uploads.count} (${formatBytes(preview.uploads.bytes)})`,
    `Download ${preview.downloads.count} (${formatBytes(preview.downloads.bytes)})`,
  ];
  if (preview.remoteDeletes.length) parts.push(`Delete ${preview.remoteDeletes.length} in the bucket`);
  if (preview.localDeletes.length) parts.push(`Delete ${preview.localDeletes.length} on this device`);
  if (preview.conflicts.length) {
    parts.push(`${preview.conflicts.length} conflict${preview.conflicts.length === 1 ? "" : "s"}`);
  }
  if (preview.skipped.length) parts.push(`Skip ${preview.skipped.length}`);
  return parts.join(" · ");
}

/** Shown before the first sync so the user confirms what will happen. */
export class PreviewModal extends Modal {
  constructor(
    app: App,
    private readonly preview: PreviewResult,
    private readonly onConfirm: () => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "Sync preview" });
    contentEl.createEl("p", { text: summarizePreview(this.preview) });
    if (this.preview.conflicts.length > 0) {
      contentEl.createEl("p", {
        text: "Files changed on both sides are left untouched; you resolve them once the sync finishes.",
      });
    }

    const buttons = contentEl.createDiv({ cls: "cloudflare-vault-sync-conflict-buttons" });
    const cancel = buttons.createEl("button", { text: "Cancel" });
    cancel.addEventListener("click", () => this.close());
    const confirm = buttons.createEl("button", { text: "Sync now", cls: "mod-cta" });
    confirm.addEventListener("click", () => this.confirm());
  }

  confirm(): void {
    this.onConfirm();
    this.close();
  }
}
