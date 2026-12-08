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
