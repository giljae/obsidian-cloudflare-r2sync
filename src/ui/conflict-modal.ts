import { App, Modal } from "obsidian";
import { diffLines, type DiffLine } from "../util/conflict-diff";
import type { ConflictFile, ConflictMode } from "../types";

export type ConflictChoice = "local" | "remote" | "keep-both";

/** The changed lines of a text conflict, or null when either side is binary. */
export function conflictDiff(conflict: ConflictFile): DiffLine[] | null {
  if (conflict.binary) return null;
  return diffLines(conflict.ours, conflict.theirs);
}

export interface ChoiceOption {
  choice: ConflictChoice;
  label: string;
}

/** The buttons the modal offers, by conflict shape (spec §10.4). */
export function conflictChoices(mode: ConflictMode): ChoiceOption[] {
  if (mode === "local-only") {
    return [
      { choice: "local", label: "Keep this device" },
      { choice: "remote", label: "Accept deletion" },
    ];
  }
  if (mode === "remote-only") {
    return [
      { choice: "remote", label: "Keep remote" },
      { choice: "local", label: "Accept deletion" },
    ];
  }
  return [
    { choice: "local", label: "Keep this device" },
    { choice: "remote", label: "Keep remote" },
    { choice: "keep-both", label: "Keep both" },
  ];
}

/**
 * Resolves conflicts one file at a time. The state machine (`current`,
 * `choices`, `choose`) is separate from rendering, so it is unit-tested.
 */
export class ConflictModal extends Modal {
  private index = 0;

  constructor(
    app: App,
    private readonly conflicts: ConflictFile[],
    private readonly onResolve: (path: string, choice: ConflictChoice) => Promise<void>
  ) {
    super(app);
  }

  onOpen(): void {
    this.render();
  }

  current(): ConflictFile | undefined {
    return this.conflicts[this.index];
  }

  choices(): ChoiceOption[] {
    const conflict = this.current();
    return conflict ? conflictChoices(conflict.mode) : [];
  }

  async choose(choice: ConflictChoice): Promise<void> {
    const conflict = this.current();
    if (!conflict) return;
    await this.onResolve(conflict.path, choice);
    this.index += 1;
    if (this.index >= this.conflicts.length) this.close();
    else this.render();
  }

  /** Resolve this and every remaining conflict with the same choice. */
  async chooseAll(choice: ConflictChoice): Promise<void> {
    while (this.current()) {
      const conflict = this.current()!;
      await this.onResolve(conflict.path, choice);
      this.index += 1;
    }
    this.close();
  }

  private render(): void {
    const conflict = this.current();
    if (!conflict) return;
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "Resolve conflict" });
    contentEl.createEl("p", {
      cls: "cloudflare-vault-sync-conflict-file",
      text: `File ${this.index + 1} of ${this.conflicts.length} · ${conflict.path}`,
    });

    const diff = conflictDiff(conflict);
    if (diff) {
      const changed = diff.filter((line) => line.kind !== "same");
      if (changed.length > 0) {
        const preview = contentEl.createDiv({ cls: "cloudflare-vault-sync-diff" });
        for (const line of changed) {
          preview.createDiv({
            cls: `cloudflare-vault-sync-diff-line cloudflare-vault-sync-${line.kind}`,
            text: `${line.kind === "removed" ? "-" : "+"} ${line.text}`,
          });
        }
      }
    }

    const columns = contentEl.createDiv({ cls: "cloudflare-vault-sync-conflict-columns" });
    const mine = columns.createDiv({ cls: "cloudflare-vault-sync-conflict-column" });
    mine.createDiv({ cls: "cloudflare-vault-sync-conflict-label", text: "This device" });
    mine.createEl("p", { text: this.sideSummary(conflict.oursSize, conflict.oursMtime) });
    mine.createEl("pre", {
      text: conflict.binary
        ? "Binary file — compare and merge by hand."
        : conflict.mode === "remote-only"
          ? "(no file)"
          : conflict.ours,
    });

    const theirs = columns.createDiv({ cls: "cloudflare-vault-sync-conflict-column" });
    theirs.createDiv({ cls: "cloudflare-vault-sync-conflict-label", text: "From R2" });
    theirs.createEl("p", { text: this.sideSummary(conflict.theirsSize, conflict.theirsMtime) });
    theirs.createEl("pre", {
      text: conflict.binary
        ? "Binary file — compare and merge by hand."
        : conflict.mode === "local-only"
          ? "(deleted remotely)"
          : conflict.theirs,
    });

    const buttons = contentEl.createDiv({ cls: "cloudflare-vault-sync-conflict-buttons" });
    for (const option of conflictChoices(conflict.mode)) {
      const button = buttons.createEl("button", { text: option.label });
      button.addEventListener("click", () => void this.choose(option.choice));
    }
    const open = buttons.createEl("button", { text: "Open file" });
    open.addEventListener("click", () => void this.app.workspace.openLinkText(conflict.path, "", false));

    const remaining = this.conflicts.length - this.index;
    if (remaining > 1) {
      const all = contentEl.createDiv({ cls: "cloudflare-vault-sync-conflict-buttons" });
      for (const option of [
        { choice: "local" as const, label: `Keep this device for all ${remaining}` },
        { choice: "remote" as const, label: `Keep remote for all ${remaining}` },
      ]) {
        const button = all.createEl("button", { text: option.label });
        button.addEventListener("click", () => void this.chooseAll(option.choice));
      }
    }
  }

  private sideSummary(size?: number, mtime?: number): string {
    const parts: string[] = [];
    if (size !== undefined) parts.push(`${size} B`);
    if (mtime !== undefined) parts.push(new Date(mtime).toLocaleString());
    return parts.join(" · ");
  }
}
