# Cloudflare R2 Vault Sync — Product Hardening (0.2.0) Design

- **Date:** 2026-12-08
- **Status:** Draft, awaiting human approval
- **Audience (confirmed):** non-technical Obsidian users installing from the
  community plugin store; **English** UI and documentation.
- **Base:** the shipped 0.1.0 implementation
  (`docs/superpowers/specs/2026-12-08-cloudflare-vault-sync-design.md`). This
  document only covers the *product-completeness* work; it changes no sync
  semantics that 0.1.0 established.

---

## 1. Intent (the why)

0.1.0 is functionally correct and well tested, but it is not yet a product a
stranger can succeed with. Three things get in a new user's way:

1. **The setup trap.** Once connected, the settings panel hides the credential
   fields, so a mistyped Secret Key or a wish to change the bucket forces a
   `Disconnect` and re-entry of everything.
2. **Silence where reassurance is needed.** The hardest part — creating an R2
   bucket and API token — is only in the README; there is no in-app guidance, no
   preview of what the first sync will do, and no progress while a large vault
   uploads, so a slow first sync looks like a hang.
3. **Weak surfaces for trouble.** Conflicts are shown as two raw text boxes
   (the line-diff code is dead), binary conflicts show blank boxes, and every
   error is a Notice that disappears — there is no lasting status, no retry.

This work makes the plugin pleasant and legible to a first-time user, without
weakening the data-safety guarantees.

## 2. Goals

- A non-technical user can go from "installed" to "synced" without leaving
  Obsidian for the how-to, and can **fix** their own mistakes.
- The user **sees what will happen before anything is written**, and sees
  progress while it happens.
- Conflicts are understandable and resolvable in place.
- Failures are visible, explained, and retryable.
- The README reads as a friendly, step-by-step guide.

## 3. Non-goals

- Changing the sync engine's reconciliation rules, conflict semantics, or the
  R2/SigV4 transport.
- Automatic bucket/token creation through the Cloudflare API (a different auth
  model; rejected).
- End-to-end encryption, multipart upload, or a remote lease lock.
- Full localization. 0.2.0 ships **English only**; strings are kept in one
  module so translation is possible later.

## 4. Anti-goals (failure even if it "works")

- Making the first sync overwrite anything before the user confirms.
- Adding a setting that does nothing, or UI text that promises behavior the
  engine does not deliver.
- Blocking auto-sync behind a modal the user cannot dismiss.
- Regressing the data-safety guarantees (never silently overwrite/resurrect).
- New dependencies that break mobile or bloat the bundle.

## 5. Constraints

- Same as 0.1.0: Obsidian 1.13.0+, desktop + mobile, `requestUrl` only,
  `DataAdapter` only, no Node globals, no telemetry.
- All new UI uses Obsidian's own components (`Modal`, `Setting`,
  `Notice`) and the existing stylesheet.
- The engine stays testable: new behavior is expressed as pure functions or
  narrow injected callbacks so it is unit-tested without a DOM.

## 6. Approach

The three options considered (full detail in the conversation):

- **A — "guide the first run" — chosen.** Fix the settings trap; add an in-app
  setup guide and a first-sync preview; add progress, a lasting status/error
  surface, retries; upgrade the conflict modal; rewrite the README. Ships 0.2.0.
- **B — "unblock only"** (settings + conflict modal + README). Rejected: leaves
  the first-run and failure experiences rough, which is exactly the complaint.
- **C — "fully automated + localized"** (Cloudflare API to create the
  bucket/token, multi-language). Rejected: a second auth model, high risk, and
  not needed to make the plugin usable.

## 7. Work items

### 7.1 Settings that can always be fixed (Critical)

- Show **every** field unconditionally: Account ID, Bucket, Prefix, Access Key
  ID, Secret Access Key, Region, advanced Endpoint, advanced Path-style.
- Above the fields, a **connection row** that always renders:
  - a one-line status (`Not connected` / `Connected · <bucket> @ <account>`),
  - **Test connection**, **Disconnect** (only enabled when connected),
  - **Setup guide** (opens the modal in §7.2).
- A change to Bucket or Prefix that no longer matches the current
  `journal.destination` shows a short warning: "Changing the bucket or prefix
  starts a fresh sync base for this vault." (`destinationFingerprint` already
  exists; the engine re-bases safely.)

### 7.2 In-app setup guide (Critical)

A `SetupGuideModal` with four numbered steps and a **Copy** button where it
helps, plus a link to the Cloudflare R2 dashboard and to the README:

1. Create an R2 bucket (link, one line: the free tier is plenty).
2. Create an R2 API token — **Object Read & Write**, scoped to the bucket
   (this is the step users get wrong; call out "not an Account API token").
3. Copy the **Access Key ID** and **Secret Access Key** (shown once).
4. Paste them here, choose a **Prefix** (defaults to the vault name), press
   **Test connection**.

Opened automatically the first time the plugin loads without credentials, and
from the **Setup guide** button afterwards.

### 7.3 First-sync preview (Critical)

- `SyncEngine.preview(): Promise<PreviewResult>` computes the plan with **no
  writes**. `PreviewResult = { uploads: FileCounts; downloads: FileCounts;
  remoteDeletes: string[]; localDeletes: string[]; conflicts: ConflictFile[];
  skipped: string[] }`.
- On the **first** sync against a destination (empty `journal`, no prior base),
  the plugin shows a `FirstSyncPreviewModal`:
  > **First sync** — pick what happens from here.
  > Upload **128** files (14 MB) · Download **3** · Conflicts **1**
  > Nothing on your device is overwritten until you choose.
  > Buttons: **Sync now** · **Cancel**

  If there are conflicts, the summary says so and **Sync now** still runs (the
  conflicting files are left untouched and the conflict dialog opens after).
- Later syncs do not prompt; the command **Preview changes** runs the same
  preview on demand.
- This is the concrete demonstration of the "never silently overwrite" promise.

### 7.4 Progress (Important)

- `EngineDeps.onProgress?: (done: number, total: number) => void`, called as
  transfer actions complete.
- The status bar shows `Syncing 12/340`; the ribbon tooltip mirrors it. The
  queue's existing `pulling`/`pushing` states stay.

### 7.5 Conflict modal upgrade (Important)

- Render a **line diff** above the columns using the existing
  `diffLines` (`util/conflict-diff.ts` — currently dead code).
- Show **size and mtime** for each side.
- Add an **Open file** button (`workspace.openLinkText`).
- For a binary side (the engine already sends `""` for un-decodable bytes),
  show "Binary file — compare and merge by hand." instead of a blank box.
- `ConflictFile` gains optional `oursSize`, `theirsSize`, `oursMtime`,
  `theirsMtime`, `binary` fields (all optional; older callers keep working).

### 7.6 Lasting status and errors, and retries (Important)

- Persist `lastError: string` and `lastErrorAt: number` alongside
  `lastSyncTime`.
- Add a **Sync status** modal (command palette **Cloudflare R2 Vault Sync: Show sync
  status**, and a settings row) showing: last sync time, last result, the last
  error with its friendly explanation, the skipped paths with reasons, and a
  **Retry** button.
- `R2Client` retries transient failures (network error, HTTP 429, 5xx) with
  bounded exponential backoff (default 4 attempts, 500 ms base, jitter) before
  surfacing the error. `412` handling stays in the engine.

### 7.7 Clearer skip messages (Nice to have)

- The engine reports skips as `SkipInfo[]` (`{ path: string; reason: string }`),
  where the reason is human (`"a:b.md" — illegal character on Windows`,
  `"clip.mov" — larger than the 256 MiB upload limit`). They are listed in the
  status modal (§7.6) instead of a truncated Notice.

### 7.8 README and packaging (Important)

- Rewrite the README as a warm, step-by-step guide: **What it does → Is it for
  me? → Create the bucket → Create the token → Install → Connect → First sync
  (with the preview) → Conflicts → Settings → Troubleshooting (with the exact
  messages the plugin shows) → Privacy → Build from source**.
- Add **hand-authored SVG mockups** (settings panel, first-sync preview,
  conflict dialog) that ship in `docs/` and render in the README. Real
  Obsidian screenshots cannot be captured by the implementer; the README
  references `docs/screenshots/*.png` slots the author fills after building.
- Add `CHANGELOG.md`; bump `manifest.json`/`package.json`/`versions.json` to
  **0.2.0**.
- Add the setup-guide content as `docs/setup-guide.md` (the same steps the modal
  shows) so it is linkable.

## 8. Module changes

```
src/
  ui/setup-guide-modal.ts     # new: 4-step guide (§7.2)
  ui/preview-modal.ts         # new: first-sync preview (§7.3)
  ui/status-modal.ts          # new: sync status / errors / skips (§7.6)
  ui/conflict-modal.ts        # upgraded (§7.5)
  ui/settings-tab.ts          # always-editable fields + connection row (§7.1)
  ui/messages.ts              # new: user-facing strings in one place
  sync/engine.ts              # preview() + onProgress + richer ConflictFile
  r2/client.ts                # transient retry/backoff
  main.ts                     # wiring: setup guide, preview, progress, status, retry
docs/
  superpowers/specs/...       # this document
  setup-guide.md              # linkable setup steps
  mockups/*.svg               # hand-authored UI mockups
  screenshots/                # author-captured real screenshots (slots)
```

## 9. Interfaces (exact)

```ts
// types.ts (additions)
interface ConflictFile {
  path: string; mode: ConflictMode; ours: string; theirs: string;
  oursSize?: number; theirsSize?: number; oursMtime?: number; theirsMtime?: number; binary?: boolean;
}
interface FileCounts { count: number; bytes: number; }
interface PreviewResult {
  uploads: FileCounts; downloads: FileCounts;
  remoteDeletes: string[]; localDeletes: string[];
  conflicts: ConflictFile[]; skipped: SkipInfo[];
}
interface SkipInfo { path: string; reason: string; }
interface PluginSettings { /* + */ lastError: string; lastErrorAt: number; setupGuideSeen: boolean; }
```
```ts
// engine.ts
interface EngineDeps { /* + */ onProgress?: (done: number, total: number) => void; }
class SyncEngine { preview(): Promise<PreviewResult>; }   // no writes
```
```ts
// r2/client.ts — internal
const RETRY_ATTEMPTS = 4; // base 500ms, exponential, jitter; on network/429/5xx
```

## 10. Calls made by the builder (check these)

- **Setup guide opens automatically** the first time the plugin loads with no
  credentials, once (tracked by a `setupGuideSeen` flag), never again.
- **First-sync preview appears only when the base is empty** for the current
  destination; changing bucket/prefix re-arms it.
- **Preview requires confirmation** on first sync (`Sync now` / `Cancel`);
  cancelling leaves the vault untouched.
- **Conflict count in the preview does not block** syncing; conflicts are
  surfaced after the transfers.
- **Binary conflicts** are detected by scanning the bytes for a NUL; only then
  is the `binary` flag set and `ours`/`theirs` left empty (so an empty text file
  is not mislabelled).
- **A pending conflict short-circuits `preview()` too**, returning the stored
  conflicts rather than a fresh plan (mirrors `sync()`).
- **`onSkip` becomes `(skips: SkipInfo[]) => void`**; the status modal and the
  Notice consume the reasons.
- **Retry parameters** (4 attempts, 500 ms, jitter) are constants, not settings.
- **Screenshots** are the author's step; the implementer ships SVG mockups and
  named slots only.
- **English-only** strings in `ui/messages.ts`; no i18n framework yet.
- **Version 0.2.0**; the changelog lists the user-visible changes.

## 11. Testing / verification

- Unit tests: `preview()` (counts, no writes — assert the store is unchanged),
  retry wrapper (retries then succeeds; gives up after N), conflict diff
  rendering input (binary vs text), settings values always present,
  `messages` lookups.
- Extend the E2E checklist: first-run setup guide, first-sync preview, a
  cancelled preview writes nothing, progress counts, a transient 5xx recovers,
  a conflict diff/Open file, the status modal shows the last error.
- `tsc --noEmit`, `npm test`, `npm run build` clean.

## 12. What's left to the builder

- Exact copy for every modal and message; the SVG mockup art.
- Exact retry backoff constants.
- Whether the status modal is a Modal or a settings-page section (Modal chosen).
- Precise preview "bytes" formatting (human-readable KB/MB).

## 13. Resolved with the human (2026-12-08)

- **Screenshots:** ship hand-authored SVG mockups now, plus empty
  `docs/screenshots/*.png` slots the author fills later (option 1). Real
  Obsidian screenshots require installing the built plugin, which the author will
  do anyway when testing before store submission; they are not a blocker for the
  README.

No open questions remain.
