// Tests run in a Node environment; expose `window` so code that uses
// `window.crypto` / `window.setTimeout` behaves like it does in Obsidian.
if (typeof (globalThis as { window?: unknown }).window === "undefined") {
  (globalThis as unknown as { window: typeof globalThis }).window = globalThis;
}
