import { App, Modal } from "obsidian";
import type { ConflictFile, ConflictMode } from "../types";

export type ConflictChoice = "local" | "remote" | "keep-both";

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

  private render(): void {
    const conflict = this.current();
    if (!conflict) return;
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "Resolve conflict" });
    contentEl.createEl("p", {
      cls: "cloudflare-r2-sync-conflict-file",
      text: `File ${this.index + 1} of ${this.conflicts.length} · ${conflict.path}`,
    });

    const columns = contentEl.createDiv({ cls: "cloudflare-r2-sync-conflict-columns" });
    const mine = columns.createDiv({ cls: "cloudflare-r2-sync-conflict-column" });
    mine.createDiv({ cls: "cloudflare-r2-sync-conflict-label", text: "This device" });
    mine.createEl("pre", { text: conflict.mode === "remote-only" ? "(no file)" : conflict.ours });

    const theirs = columns.createDiv({ cls: "cloudflare-r2-sync-conflict-column" });
    theirs.createDiv({ cls: "cloudflare-r2-sync-conflict-label", text: "From R2" });
    theirs.createEl("pre", { text: conflict.mode === "local-only" ? "(deleted remotely)" : conflict.theirs });

    const buttons = contentEl.createDiv({ cls: "cloudflare-r2-sync-conflict-buttons" });
    for (const option of conflictChoices(conflict.mode)) {
      const button = buttons.createEl("button", { text: option.label });
      button.addEventListener("click", () => void this.choose(option.choice));
    }
  }
}
