/** Minimal stand-ins for the Obsidian API used by unit tests. */

export class FakeElement {
  classes = new Set<string>();
  text = "";
  attrs: Record<string, string> = {};
  click?: () => void;

  addClass(cls: string): void {
    this.classes.add(cls);
  }
  setText(text: string): void {
    this.text = text;
  }
  toggleClass(cls: string, on?: boolean): void {
    if (on) this.classes.add(cls);
    else this.classes.delete(cls);
  }
  setAttribute(name: string, value: string): void {
    this.attrs[name] = value;
  }
  onClickEvent(callback: () => void): void {
    this.click = callback;
  }
}

export async function requestUrl(): Promise<never> {
  throw new Error("requestUrl is not mocked");
}

(FakeElement.prototype as unknown as Record<string, unknown>).empty = function (): void {};
(FakeElement.prototype as unknown as Record<string, unknown>).createEl = function (): FakeElement {
  return new FakeElement();
};
(FakeElement.prototype as unknown as Record<string, unknown>).createDiv = function (): FakeElement {
  return new FakeElement();
};
(FakeElement.prototype as unknown as Record<string, unknown>).addEventListener = function (): void {};

export class Modal {
  app: unknown;
  contentEl = new FakeElement();
  constructor(app: unknown) {
    this.app = app;
  }
  open(): void {
    (this as unknown as { onOpen?: () => void }).onOpen?.();
  }
  close(): void {
    (this as unknown as { onClose?: () => void }).onClose?.();
  }
}

export class PluginSettingTab {
  app: unknown;
  plugin: unknown;
  constructor(app: unknown, plugin: unknown) {
    this.app = app;
    this.plugin = plugin;
  }
  update(): void {}
  display(): void {}
}

export class Notice {
  constructor(public message?: string) {}
}

export class TFile {}
export class TFolder {}
export class FileSystemAdapter {
  constructor(private base = "") {}
  getBasePath(): string {
    return this.base;
  }
}
export class Plugin {
  app: unknown = {};
  manifest: unknown = {};
  addStatusBarItem(): FakeElement {
    return new FakeElement();
  }
  addRibbonIcon(): FakeElement {
    return new FakeElement();
  }
  addSettingTab(): void {}
  addCommand(): void {}
  registerEvent(): void {}
  registerDomEvent(): void {}
  async loadData(): Promise<unknown> {
    return null;
  }
  async saveData(): Promise<void> {}
}
