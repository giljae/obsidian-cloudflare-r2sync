# Cloudflare R2 Vault Sync — Product Hardening (0.2.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the working 0.1.0 plugin into a product a non-technical user can set up, run, and recover from — always-editable settings, an in-app setup guide, a first-sync preview, progress, a lasting status/error surface, retries, an upgraded conflict dialog, and a friendly README.

**Architecture:** No change to sync semantics. The engine gains a read-only `preview()` that reuses the existing three-way classification, reports skips as `{path, reason}`, and reports progress through an injected callback. New Obsidian modals (`SetupGuideModal`, `PreviewModal`, `StatusModal`) wrap small pure helpers so they are unit-tested without a DOM. `R2Client` retries transient failures. User-facing strings live in `ui/messages.ts`.

**Tech Stack:** TypeScript, Obsidian API, esbuild, vitest, `hash-wasm` (unchanged).

**Spec:** `docs/superpowers/specs/2026-12-08-cloudflare-vault-sync-product-design.md`

## Global Constraints

- Obsidian **1.13.0+**; `isDesktopOnly: false`; desktop + mobile.
- All HTTP through Obsidian `requestUrl` (`throw: false`); all filesystem through `DataAdapter`; no Node globals at runtime.
- Credentials live only in `data.json`; never uploaded. The plugin's `data.json` and `journal.json` stay excluded.
- **Do not change** the 0.1.0 sync rules, conflict modes, tombstones, path-safety, or exclusions.
- English-only strings, centralized in `src/ui/messages.ts`.
- New UI uses Obsidian components only; class prefix `cloudflare-vault-sync-`.
- Retry constants: `RETRY_ATTEMPTS = 4`, `RETRY_BASE_MS = 500`, exponential with jitter; retry on a thrown network error and on HTTP `429`/`5xx`. `412` stays in the engine.
- Version **0.2.0** in `manifest.json`, `package.json`, `versions.json`.

## Review Focus

Input classes / failure modes the spec implies; each gets its test in the owning task:

1. `preview()` must perform **no writes** to the bucket or the vault, on any plan — including the first sync of a populated vault against a populated bucket (Task 5).
2. Cancelling the first-sync preview must leave bucket and vault untouched (Task 8).
3. A transient network/5xx failure is retried, then surfaced exactly once if it persists (Task 3).
4. A **binary** conflict is never rendered as a text diff, and an empty text file is not mislabelled binary (Task 6).
5. After connecting, changing Bucket or Prefix must warn and re-base rather than cross-apply a stale base (Task 10).

---

## Task 1: Types, settings, and the messages module

**Files:**
- Modify: `src/types.ts`
- Create: `src/ui/messages.ts`
- Test: `tests/types.test.ts`, `tests/ui/messages.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `SkipInfo { path: string; reason: string }`; `FileCounts { count: number; bytes: number }`; `PreviewResult { uploads: FileCounts; downloads: FileCounts; remoteDeletes: string[]; localDeletes: string[]; conflicts: ConflictFile[]; skipped: SkipInfo[] }`; `ConflictFile` gains optional `oursSize?`, `theirsSize?`, `oursMtime?`, `theirsMtime?`, `binary?`; `PluginSettings` gains `lastError: string`, `lastErrorAt: number`, `setupGuideSeen: boolean`; `formatMessage(template: string, params: Record<string, string | number>): string`. (`SyncResult.skipped` is **left as `string[]`** here and changed in Task 3, so this task stays green.)

- [ ] **Step 1: Write the failing tests**

`tests/types.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { DEFAULT_SETTINGS } from "../src/types";

describe("DEFAULT_SETTINGS additions", () => {
  it("adds the product-hardening fields with safe defaults", () => {
    expect(DEFAULT_SETTINGS.lastError).toBe("");
    expect(DEFAULT_SETTINGS.lastErrorAt).toBe(0);
    expect(DEFAULT_SETTINGS.setupGuideSeen).toBe(false);
  });
});
```

`tests/ui/messages.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { formatMessage } from "../../src/ui/messages";

describe("formatMessage", () => {
  it("replaces named placeholders", () => {
    expect(formatMessage("Upload {count} files to {bucket}", { count: 3, bucket: "notes" })).toBe(
      "Upload 3 files to notes"
    );
  });
  it("leaves unknown placeholders untouched", () => {
    expect(formatMessage("Hi {name}", {})).toBe("Hi {name}");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/types.test.ts tests/ui/messages.test.ts`
Expected: FAIL — new fields/functions missing.

- [ ] **Step 3: Implement the type additions and `formatMessage`**

Add the types and `DEFAULT_SETTINGS` fields from the Interfaces block. `formatMessage` replaces `{name}` tokens present in `params`, leaving the rest. Add the user-facing strings the later tasks reference to `messages.ts` (plain string constants is enough).

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/types.test.ts tests/ui/messages.test.ts && npx tsc --noEmit`
Expected: PASS, no type errors (no existing code is affected).

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: add product-hardening types and message formatting"
```

---

## Task 2: Transient retry in the R2 client

**Files:**
- Modify: `src/r2/client.ts`
- Test: `tests/r2/client.test.ts`

**Interfaces:**
- Consumes: `R2Client`, `RequestFn` (existing).
- Produces: `R2Client` constructor gains an optional third parameter `options?: { retryAttempts?: number; retryBaseMs?: number; sleep?: (ms: number) => Promise<void> }`; the client retries transient failures before throwing.

- [ ] **Step 1: Write the failing tests**

Add to `tests/r2/client.test.ts`:

```ts
it("retries a transient network error then succeeds", async () => {
  let calls = 0;
  const request: RequestFn = async () => {
    calls += 1;
    if (calls < 3) throw new Error("network down");
    return { status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0) };
  };
  const client = new R2Client(config, request, { retryAttempts: 4, retryBaseMs: 0, sleep: async () => {} });
  await expect(client.head("a.md")).resolves.toBeTruthy();
  expect(calls).toBe(3);
});

it("gives up after the configured attempts", async () => {
  let calls = 0;
  const request: RequestFn = async () => {
    calls += 1;
    throw new Error("network down");
  };
  const client = new R2Client(config, request, { retryAttempts: 2, retryBaseMs: 0, sleep: async () => {} });
  await expect(client.head("a.md")).rejects.toThrow();
  expect(calls).toBe(2);
});

it("does not retry a 404", async () => {
  let calls = 0;
  const request: RequestFn = async () => {
    calls += 1;
    return { status: 404, headers: {}, arrayBuffer: new TextEncoder().encode("<Error><Code>NoSuchKey</Code></Error>").buffer };
  };
  const client = new R2Client(config, request, { retryAttempts: 4, retryBaseMs: 0, sleep: async () => {} });
  await expect(client.head("a.md")).rejects.toMatchObject({ status: 404 });
  expect(calls).toBe(1);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/r2/client.test.ts`
Expected: FAIL — the third constructor argument is ignored / no retry.

- [ ] **Step 3: Implement retry**

Wrap the `this.request(...)` call in a helper that retries when the call **throws** (network) or the response status is `429`/`>=500`, up to `retryAttempts`, awaiting `sleep(delay)` with exponential delay plus jitter. A response that is returned is only retried on those statuses; everything else is returned for `ensureOk` to classify. Defaults come from the Global Constraints.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/r2/client.test.ts && npx tsc --noEmit`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: retry transient R2 failures with backoff"
```

---

## Task 3: Engine — skip reasons and progress

**Files:**
- Modify: `src/sync/engine.ts`
- Test: `tests/sync/engine.test.ts`

**Interfaces:**
- Consumes: `SkipInfo` (Task 1), `findUnsafePaths` (existing).
- Produces: `EngineDeps.onSkip?: (skips: SkipInfo[]) => void` (was `string[]`); `SyncResult.skipped` becomes `SkipInfo[]`; `EngineDeps.onProgress?: (done: number, total: number) => void`; skip reasons derived from `findUnsafePaths` kinds (`case-collision` → `"collides with <other> on this platform"`, `windows-invalid` → the existing `detail`, `non-nfc` → `"filename is not NFC-normalised"`) and oversize (`"larger than the <N> MiB upload limit"`).

- [ ] **Step 1: Write the failing tests**

In `tests/sync/engine.test.ts`, change `makeEngine` so `skipped` collects `SkipInfo[]` (`onSkip: (skips) => skipped.push(...skips)`). Update existing assertions to map paths:
`expect(skipped.map((s) => s.path).sort()).toEqual([...])`. Add:

```ts
it("reports a human reason for each skipped path", async () => {
  const a = new MemoryAdapter();
  const r2 = new FakeR2();
  r2.seed("vault/a:b.md", "remote");
  const { engine, skipped } = makeEngine(a, r2);
  await engine.sync([]);
  expect(skipped.find((s) => s.path === "a:b.md")!.reason).toMatch(/character/i);
});

it("reports progress for transfers", async () => {
  const a = new MemoryAdapter();
  await a.write("a.md", "1");
  await a.write("b.md", "2");
  const r2 = new FakeR2();
  r2.seed("vault/c.md", "3");
  const seen: [number, number][] = [];
  const { engine } = makeEngine(a, r2, { onProgress: (d, t) => seen.push([d, t]) });
  await engine.sync([]);
  expect(seen.at(-1)).toEqual([3, 3]);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/sync/engine.test.ts`
Expected: FAIL — `onSkip` still takes strings; no progress.

- [ ] **Step 3: Implement skip reasons, progress, and the `SyncResult.skipped` type**

Change `SyncResult.skipped` to `SkipInfo[]` and update the engine's `note` to build `SkipInfo[]`; map `UnsafePath` to a reason; add the oversize reason. Count `total` = number of upload+download+delete actions, call `onProgress(done, total)` after each executed transfer (and once with `(0, total)` before transfers begin). The queue test's `skipped: []` still satisfies the type.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/sync/engine.test.ts && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: engine reports skip reasons and progress"
```

---

## Task 4: Engine — read-only `preview()`

**Files:**
- Modify: `src/sync/engine.ts`
- Test: `tests/sync/engine.test.ts`

**Interfaces:**
- Consumes: `PreviewResult`, `FileCounts` (Task 1); the existing classification.
- Produces: `SyncEngine.preview(): Promise<PreviewResult>`. When `journal.conflicts` is non-empty it returns those as `conflicts` with empty counts (mirrors `sync()`).

- [ ] **Step 1: Write the failing tests**

```ts
it("preview computes counts and writes nothing", async () => {
  const a = new MemoryAdapter();
  await a.write("new.md", "hello");
  const r2 = new FakeR2();
  r2.seed("vault/remote.md", "r");
  const { engine, journal } = makeEngine(a, r2);
  const before = [...r2.objects.keys()].sort();
  const preview = await engine.preview();
  expect(preview.uploads.count).toBe(1);
  expect(preview.downloads.count).toBe(1);
  expect([...r2.objects.keys()].sort()).toEqual(before);
  expect(await a.exists("remote.md")).toBe(false);
  expect(await journal.load()).toBeNull();
});

it("preview reports conflicts without writing", async () => {
  const a = new MemoryAdapter();
  await a.write("a.md", "local");
  const r2 = new FakeR2();
  r2.seed("vault/a.md", "remote");
  const { engine } = makeEngine(a, r2);
  const preview = await engine.preview();
  expect(preview.conflicts).toHaveLength(1);
  expect(await a.read("a.md")).toBe("local");
  expect(new TextDecoder().decode(r2.get("vault/a.md")!.bytes)).toBe("remote");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/sync/engine.test.ts`
Expected: FAIL — `preview` does not exist.

- [ ] **Step 3: Implement `preview()`**

Extract the classification half of `run()` into a private method that returns the plans, the classification maps, the skip list, and the undeclared-id counts; have both `run()` and `preview()` use it. `preview()` must not call `journal.save`, `upload`, `downloadObject`, `delete`, `writeTombstone`, or `adapter.writeBinary`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/sync/engine.test.ts && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: add a write-free sync preview"
```

---

## Task 5: Engine — richer conflict records

**Files:**
- Modify: `src/sync/engine.ts`
- Test: `tests/sync/engine.test.ts`

**Interfaces:**
- Consumes: `ConflictFile` optional fields (Task 1).
- Produces: every `ConflictFile` the engine emits carries `oursSize`, `theirsSize`, `oursMtime`, `theirsMtime` when known, and `binary: true` when either side contains a NUL byte (in which case `ours`/`theirs` may be `""`).

- [ ] **Step 1: Write the failing tests**

```ts
it("marks a binary conflict and does not decode it", async () => {
  const a = new MemoryAdapter();
  await a.writeBinary("a.bin", new Uint8Array([1, 0, 2]));
  const r2 = new FakeR2();
  const { engine } = makeEngine(a, r2);
  await engine.sync([]);
  await a.writeBinary("a.bin", new Uint8Array([3, 0, 4]));
  r2.seed("vault/a.bin", new Uint8Array([5, 0, 6]));
  const res = await engine.sync([]);
  expect(res.conflicts[0].binary).toBe(true);
  expect(res.conflicts[0].ours).toBe("");
});

it("does not mark an empty text file as binary", async () => {
  const a = new MemoryAdapter();
  await a.write("a.md", "x");
  const r2 = new FakeR2();
  const { engine } = makeEngine(a, r2);
  await engine.sync([]);
  await a.write("a.md", "");
  r2.seed("vault/a.md", "y");
  const res = await engine.sync([]);
  expect(res.conflicts[0].binary).toBe(false);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/sync/engine.test.ts`
Expected: FAIL — no `binary`/size/time fields.

- [ ] **Step 3: Implement the enrichment**

Add a helper that reads a local/remote side once, returns `{ text, size, mtime, binary }`, and use it when building every `ConflictFile` (both in `run()` and `describeConflicts()`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/sync/engine.test.ts && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: enrich conflict records for the dialog"
```

---

## Task 6: Conflict dialog upgrade

**Files:**
- Modify: `src/ui/conflict-modal.ts`
- Test: `tests/ui/conflict-modal.test.ts`

**Interfaces:**
- Consumes: `ConflictFile`, `diffLines` (existing).
- Produces: `export function conflictDiff(conflict: ConflictFile): DiffLine[] | null` (null when `binary`); `conflictChoices` (unchanged); the modal shows sizes/mtimes, the diff, a binary note, and an **Open file** button.

- [ ] **Step 1: Write the failing tests**

```ts
import { conflictDiff } from "../../src/ui/conflict-modal";

it("returns no diff for a binary conflict", () => {
  expect(conflictDiff({ path: "a.bin", mode: "both", ours: "", theirs: "", binary: true })).toBeNull();
});
it("diffs the two text sides", () => {
  const diff = conflictDiff({ path: "a.md", mode: "both", ours: "a\nb", theirs: "a\nc" })!;
  expect(diff.some((l) => l.kind === "removed" && l.text === "b")).toBe(true);
  expect(diff.some((l) => l.kind === "added" && l.text === "c")).toBe(true);
});
```
Also assert the modal's state machine still resolves each conflict and closes after the last (existing test), and that `choose` is unaffected by the new rendering.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/ui/conflict-modal.test.ts`
Expected: FAIL — `conflictDiff` missing.

- [ ] **Step 3: Implement**

Add `conflictDiff`. In `render()`: show `size · mtime` per side, render the diff lines when not binary (classes `cloudflare-vault-sync-removed`/`-added`), show the binary note instead of the `pre` blocks when `binary`, and add an **Open file** button calling `this.app.workspace.openLinkText(conflict.path, "", false)`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/ui/conflict-modal.test.ts && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: show a diff, sizes, and Open file in conflicts"
```

---

## Task 7: Setup guide modal

**Files:**
- Create: `src/ui/setup-guide-modal.ts`
- Test: `tests/ui/setup-guide-modal.test.ts`

**Interfaces:**
- Consumes: `Modal` (Obsidian), `messages` (Task 1).
- Produces: `export const SETUP_STEPS: { title: string; body: string }[]` (four steps); `class SetupGuideModal extends Modal { constructor(app: App); open(): void }`.

- [ ] **Step 1: Write the failing test**

```ts
import { SETUP_STEPS } from "../../src/ui/setup-guide-modal";

it("has four steps covering bucket, token, keys, and connect", () => {
  expect(SETUP_STEPS).toHaveLength(4);
  expect(SETUP_STEPS[1].body).toMatch(/Object Read & Write/);
  expect(SETUP_STEPS[1].body).toMatch(/Account API token/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/setup-guide-modal.test.ts` — expected FAIL.

- [ ] **Step 3: Implement**

Define `SETUP_STEPS` and render them in `onOpen()` with a **Copy**/link button where useful and an "Open Cloudflare R2" button (`window.open`). The text must call out "an R2 API token, **not** an Account API token".

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/setup-guide-modal.test.ts && npx tsc --noEmit` — expected PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: add the in-app R2 setup guide"
```

---

## Task 8: First-sync preview modal

**Files:**
- Create: `src/ui/preview-modal.ts`
- Test: `tests/ui/preview-modal.test.ts`

**Interfaces:**
- Consumes: `PreviewResult` (Task 1), `Modal`.
- Produces: `export function summarizePreview(preview: PreviewResult): string`; `class PreviewModal extends Modal { constructor(app: App, preview: PreviewResult, onConfirm: () => void); confirm(): void }`.

- [ ] **Step 1: Write the failing tests**

```ts
import { PreviewModal, summarizePreview } from "../../src/ui/preview-modal";
import type { App } from "obsidian";

const empty = { uploads: { count: 0, bytes: 0 }, downloads: { count: 0, bytes: 0 }, remoteDeletes: [], localDeletes: [], conflicts: [], skipped: [] };

it("summarizes counts in one line", () => {
  const s = summarizePreview({ ...empty, uploads: { count: 2, bytes: 2048 }, conflicts: [{ path: "a", mode: "both", ours: "", theirs: "" }] });
  expect(s).toMatch(/Upload 2/);
  expect(s).toMatch(/1 conflict/);
});

it("confirms only when the user chooses to", () => {
  let confirmed = 0;
  const modal = new PreviewModal({} as App, empty, () => { confirmed += 1; });
  modal.confirm();
  expect(confirmed).toBe(1);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/ui/preview-modal.test.ts` — expected FAIL.

- [ ] **Step 3: Implement**

`summarizePreview` builds the one-line summary (human-readable bytes). `PreviewModal` renders the summary, the conflict note when present, and **Sync now** / **Cancel** buttons; only **Sync now** calls `confirm()` (then `onConfirm()` and closes).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/ui/preview-modal.test.ts && npx tsc --noEmit` — expected PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: add the first-sync preview dialog"
```

---

## Task 9: Status / error modal

**Files:**
- Create: `src/ui/status-modal.ts`
- Test: `tests/ui/status-modal.test.ts`

**Interfaces:**
- Consumes: `PluginSettings`, `SkipInfo` (Task 1), `Modal`.
- Produces: `export function statusLines(settings: PluginSettings, skips: SkipInfo[]): string[]`; `class StatusModal extends Modal { constructor(app: App, settings: PluginSettings, skips: SkipInfo[], onRetry: () => void) }`.

- [ ] **Step 1: Write the failing tests**

```ts
import { statusLines } from "../../src/ui/status-modal";
import { DEFAULT_SETTINGS } from "../../src/types";

it("reports the last error and skipped reasons", () => {
  const s = { ...DEFAULT_SETTINGS, lastError: "Access denied — the R2 API token may lack Object Read & Write.", lastErrorAt: 1000 };
  const lines = statusLines(s, [{ path: "a:b.md", reason: "illegal character" }]);
  expect(lines.join("\n")).toMatch(/Access denied/);
  expect(lines.join("\n")).toMatch(/a:b\.md — illegal character/);
});
it("says so when there is nothing to report", () => {
  expect(statusLines(DEFAULT_SETTINGS, []).join("\n")).toMatch(/No errors/i);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/ui/status-modal.test.ts` — expected FAIL.

- [ ] **Step 3: Implement**

`statusLines` returns the lines (last sync time, last error or "No errors recorded", skipped reasons). The modal renders them plus a **Retry** button calling `onRetry`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/status-modal.test.ts && npx tsc --noEmit` — expected PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: add a sync status and error dialog"
```

---

## Task 10: Always-editable settings

**Files:**
- Modify: `src/ui/settings-tab.ts`
- Test: `tests/ui/settings-tab.test.ts`

**Interfaces:**
- Consumes: `PluginSettings`, `connectionStatusLabel` (existing).
- Produces: `getSettingDefinitions()` always includes the credential `control`s (keys `accountId`, `bucket`, `prefix`, `accessKeyId`, `secretAccessKey`, `region`, `endpoint`, `pathStyle`) and a connection row with **Test connection**, **Disconnect**, **Setup guide**; `export function destinationChangedHint(settings: PluginSettings, journalDestination: string | null, fingerprint: string): boolean`; `SettingsTabHost` gains `openSetupGuide?(): void`.

- [ ] **Step 1: Write the failing tests**

```ts
it("shows the credential fields even when connected", () => {
  const settings = { ...DEFAULT_SETTINGS, accountId: "a", bucket: "b", accessKeyId: "k", secretAccessKey: "s" };
  const tab = new CloudflareR2SyncSettingsTab({} as App, makeHost(settings));
  const keys = collectControlKeys(tab.getSettingDefinitions());
  expect(keys).toContain("accountId");
  expect(keys).toContain("secretAccessKey");
});

it("warns when the destination changed", () => {
  const settings = { ...DEFAULT_SETTINGS, bucket: "new" };
  expect(destinationChangedHint(settings, "old-fp", "new-fp")).toBe(true);
  expect(destinationChangedHint(settings, null, "new-fp")).toBe(false);
});
```
(Add a small `collectControlKeys` walker in the test.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/ui/settings-tab.test.ts` — expected FAIL.

- [ ] **Step 3: Implement**

Remove the connected/not-connected branch; always render the connection row and the credential controls. Add the **Setup guide** button (`this.host.openSetupGuide?.()`). Add `destinationChangedHint(settings, journalDestination, fingerprint)` = `journalDestination !== null && journalDestination !== fingerprint` — the caller passes the current fingerprint from `destinationFingerprint(config)`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/ui/settings-tab.test.ts && npx tsc --noEmit` — expected PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: keep settings editable and add the setup guide entry"
```

---

## Task 11: Wire the plugin entry

**Files:**
- Modify: `src/main.ts`
- Test: `tests/main.test.ts`

**Interfaces:**
- Consumes: everything above; `PreviewModal`, `StatusModal`, `SetupGuideModal`, `destinationFingerprint`.
- Produces: `export function shouldShowSetupGuide(settings: PluginSettings): boolean`; `export function isFirstSync(journal: Journal | null): boolean`; the plugin opens the setup guide once, previews the first sync, streams progress to the status bar, persists `lastError`, exposes a **Show sync status** command, and passes retry options to `R2Client`.

- [ ] **Step 1: Write the failing tests**

```ts
import { shouldShowSetupGuide, isFirstSync } from "../src/main";

it("shows the guide only on the first run without credentials", () => {
  expect(shouldShowSetupGuide({ ...DEFAULT_SETTINGS, setupGuideSeen: false })).toBe(true);
  expect(shouldShowSetupGuide({ ...DEFAULT_SETTINGS, setupGuideSeen: true })).toBe(false);
  expect(shouldShowSetupGuide({ ...DEFAULT_SETTINGS, accountId: "a", bucket: "b", accessKeyId: "k", secretAccessKey: "s" })).toBe(false);
});

it("recognises the first sync", () => {
  expect(isFirstSync(null)).toBe(true);
  expect(isFirstSync({ version: 1, destination: "d", files: {}, conflicts: {} })).toBe(true);
  expect(isFirstSync({ version: 1, destination: "d", files: { "a.md": { fp: "x", etag: "e", size: 1, mtime: 2, device: "d", syncedAt: 3 } }, conflicts: {} })).toBe(false);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/main.test.ts` — expected FAIL.

- [ ] **Step 3: Implement the wiring**

- On load: if `shouldShowSetupGuide`, open `SetupGuideModal` and set `setupGuideSeen = true`.
- Before a sync whose journal `isFirstSync`, call `engine.preview()` and show `PreviewModal`; on confirm, run the sync.
- Pass `onProgress` to the engine → `setStatus("pushing", "Syncing d/t")` and update the status bar text.
- On any failed sync, store `lastError`/`lastErrorAt` in settings (from `classifyR2Error`) and show a Notice; on success clear them.
- Add the command **Show sync status** and a settings row that open `StatusModal`; pass a Retry that calls `triggerManualSync`.
- Construct `R2Client` with the retry defaults; recover R2 errors through `classifyR2Error`.
- Apply the `destinationChangedHint` warning in the settings row (needs the loaded journal destination; load it lazily).

- [ ] **Step 4: Run tests, typecheck, and build**

Run: `npx vitest run tests/main.test.ts && npx tsc --noEmit && npm run build`
Expected: tests PASS, no type errors, `main.js` written.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: wire setup guide, preview, progress, and status"
```

---

## Task 12: README, changelog, mockups, and version 0.2.0

**Files:**
- Modify: `README.md`, `manifest.json`, `package.json`, `versions.json`
- Create: `CHANGELOG.md`, `docs/setup-guide.md`, `docs/mockups/settings.svg`, `docs/mockups/first-sync.svg`, `docs/mockups/conflict.svg`
- Create: `docs/screenshots/.gitkeep`

**Interfaces:**
- Consumes: the built plugin and the modals' copy.
- Produces: user-facing docs and the version bump.

- [ ] **Step 1: Bump the version**

Set `0.2.0` in `manifest.json`, `package.json`, and add `"0.2.0": "1.13.0"` to `versions.json`.

- [ ] **Step 2: Write `CHANGELOG.md`**

List the user-visible 0.2.0 changes (setup guide, first-sync preview, progress, editable settings, conflict diff/open, status dialog, retries).

- [ ] **Step 3: Write `docs/setup-guide.md` and the README**

`docs/setup-guide.md` mirrors `SETUP_STEPS`. Rewrite the README as the friendly flow from spec §7.8, embedding the three SVGs from `docs/mockups/` and leaving a `docs/screenshots/*.png` slot per screen (with an HTML comment noting the author fills it).

- [ ] **Step 4: Draw the three SVG mockups**

Hand-authored SVGs (settings panel, first-sync preview, conflict dialog), matching the real labels, on an Obsidian-like dark background. They must be valid standalone SVG and render in GitHub's Markdown.

- [ ] **Step 5: Verify and commit**

Run: `npm run build && npx tsc --noEmit`
Expected: clean.

```bash
git add -A && git commit -m "docs: rewrite the README and ship 0.2.0 docs"
```

---

## Task 13: Full verification and the E2E checklist

**Files:**
- Modify: `docs/superpowers/plans/e2e-checklist.md`

**Interfaces:**
- Consumes: the built plugin.

- [ ] **Step 1: Run the whole suite, typecheck, and build**

Run: `npm test && npx tsc --noEmit && npm run build`
Expected: all PASS, `main.js` present.

- [ ] **Step 2: Extend the E2E checklist**

Add: the setup guide opens once on first run; the first-sync preview shows counts and cancelling writes nothing; progress counts advance during a large sync; a conflict shows a diff and **Open file**; a transient `5xx` recovers; the status dialog shows the last error and retries.

- [ ] **Step 3: Commit**

```bash
git add -A && git commit -m "docs: extend the end-to-end checklist for 0.2.0"
```

---

## Self-Review

- **Spec coverage:** §7.1→Task 10; §7.2→Task 7/11; §7.3→Task 4/8/11; §7.4→Task 3/11; §7.5→Task 5/6; §7.6→Task 2/9/11; §7.7→Task 3; §7.8→Task 12; §9 interfaces→Tasks 1–10; §11 tests→every task plus Task 13.
- **Type consistency:** `SkipInfo`/`PreviewResult`/`FileCounts` are defined in Task 1 and used in Tasks 3/4/8/9/11; `onSkip` is `SkipInfo[]` everywhere after Task 3; `conflictDiff` returns `DiffLine[] | null` in Task 6; `destinationChangedHint` and `shouldShowSetupGuide`/`isFirstSync` signatures match their tests.
- **Review Focus tests:** 1→Task 4, 2→Task 8, 3→Task 2, 4→Task 5/6, 5→Task 10.
- **Deferred (out of scope for 0.2.0):** automatic conflict strategies, multipart upload, E2EE, i18n framework, Cloudflare-API bucket/token creation, a remote lease lock, and real screenshots (author).
