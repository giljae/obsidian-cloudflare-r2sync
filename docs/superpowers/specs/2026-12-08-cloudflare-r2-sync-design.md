# Cloudflare R2 Vault Sync — Design

- **Date:** 2026-12-08
- **Status:** Draft, awaiting human approval
- **Name (confirmed):** display name **"Cloudflare R2 Vault Sync"**; plugin id
  **`cloudflare-vault-sync`**; source repo **`obsidian-cloudflare-r2sync`**.
- **README language (confirmed):** English.
- **Lineage:** a **new plugin written from scratch**, sibling to
  `obsidian-github-sync` (same author, MIT). It reuses that plugin's *approach*
  and its **pure utility modules** (exclusions, path safety, sync queue, status
  UI), but not its Git engine. The Git engine is replaced by an S3 client and a
  three-way reconciliation engine.

---

## 1. Intent (the why)

Obsidian users who sync through `obsidian-github-sync` hit GitHub's ~1 GB
repository soft limit once a vault grows attachments (images, PDFs, audio).
Cloudflare R2 is cheap object storage (10 GB free tier, no egress fees) and is
the natural next backend for the same "your data, your storage, no
subscription, no server" promise.

The problem to solve is *not* "copy the Git plugin onto R2". R2 has **no
commits, no merge base, and no fast-forward** — a Git engine cannot run on it.
The real problem is **keeping several devices, on five operating systems, in
step through a store that only offers list / get / put / delete**, without ever
silently overwriting, resurrecting, or deleting a note.

## 2. Goals

- Sync the **whole vault** (vault root ↔ a prefix in one R2 bucket the user
  owns). No local-path setting.
- Work on **desktop and mobile** (Windows, macOS, Linux, Android, iOS) with no
  native binaries and no Node globals.
- **Capacity-first:** handle large attachments with multipart upload and ranged
  download; never buffer a whole large file in memory.
- **Never silently lose data.** Any edit/delete collision is surfaced to the
  user; adoption of a non-empty bucket never overwrites a differing local file.
- Connect by pasting **R2 S3 credentials** (Account ID, bucket, Access Key ID,
  Secret Access Key), signed with AWS SigV4 in-plugin.
- A **ribbon icon** and **status bar** that trigger a sync and reflect state.
- A **friendly, thorough README** a non-technical user can follow.

## 3. Non-goals

- A general S3 browser (no bucket management, no object browsing UI).
- Syncing **part** of a vault — the whole vault is the unit.
- Multiple buckets per vault, or multiple vaults per bucket *without* a prefix.
- End-to-end encryption (v1). The bucket is the user's own and private.
- Native Git history, branches, or line-level text merging.
- Theming beyond Obsidian's components + one stylesheet.

## 4. Anti-goals (failure even if it "works")

- Ever syncing the Secret Access Key or any credential into the bucket.
- Silently overwriting a file that differs on the two sides.
- Silently deleting a file because the other side did not have it.
- Resurrecting a deleted file on a freshly-installed device without asking.
- Breaking mobile (no `require('fs')`, no Node globals at runtime, no OOM on
  large files).
- Requiring a server, an account with us, or a third-party service.
- Cross-device churn from OS housekeeping files, device-specific config, or
  line-ending rewrites.

## 5. Constraints

- Obsidian **1.13.0+**; `isDesktopOnly: false`.
- **Cross-platform:** identical behavior on all five OSes. Filesystem access
  only through Obsidian's `DataAdapter`; HTTP only through `requestUrl`.
- **HTTP only through `requestUrl`** (CORS-safe on desktop and mobile), so the
  bucket needs **no CORS configuration**.
- **AWS SigV4** signing implemented in-plugin. Hashing/HMAC through
  `crypto.subtle` when present, with a bundled pure-JS SHA-256/HMAC fallback
  (`hash-wasm`) for webviews where `crypto.subtle` is restricted.
- **R2 S3 endpoint:** `https://<accountId>.r2.cloudflarestorage.com`,
  `region = auto`, virtual-hosted style (`<bucket>.<accountId>.r2...`).
  An advanced **endpoint override** + **path-style** toggle allows MinIO and
  other S3-compatible servers for development/testing.
- Credentials persist only through `saveData()` (`data.json`), never synced.
- The base (last-synced) journal is a **local** file, never uploaded.

## 6. Approaches considered

### 6.1 Sync engine (the real fork)

A survey of the field informed this (see §15). Every mature S3/R2 Obsidian
sync stores a per-file **common ancestor ("base")** and compares **content
hashes**, using mtime only as a hint. Three ways to build it were weighed:

- **(A) Three-way reconciliation against a per-file base; base stored locally,
  content identity also written onto each remote object as S3 custom
  metadata. — Chosen.**
  Deterministic, converges across devices, detects true deletions, and makes a
  remote object self-describing so a fresh device can compare identity without
  downloading. Validated by `obsidian-s3-sync-and-backup` (3-way decision
  table + per-object fingerprint metadata + ETag fast path) and
  `remotely-save` v3 (3-way against local previous-sync history).
- **(B) Two-way content compare, user picks direction on every difference**
  (the `obsidian-aws-s3-sync` shape). Simple, but no base means deletes and
  offline edits are unsafe, and every run prompts on unchanged-but-differing
  files. Rejected.
- **(C) A revision database / journal protocol** (the `self-hosted-livesync`
  shape: content-addressed chunks, MVCC revision trees, journal packs).
  The most powerful and the only one doing automatic line merges, but it drags
  in CouchDB-class complexity and a much larger surface. Rejected for v1;
  a source of borrowable ideas (content identity, tombstones, conservative
  "ask the user" rules).

### 6.2 Where the ancestor lives

- **(A) Local base journal + per-object S3 custom metadata. — Chosen.**
  No single hot "manifest" object that every device rewrites (the failure mode
  that led `remotely-save` to drop remote metadata). The remote stays
  self-describing through `x-amz-meta-*` on each object.
- **(B) A single remote `manifest.json`** written every sync. One extra hot
  object with cross-device write races and one more failure point. Rejected.
- **(C) Local base only** (no remote metadata). Simplest, but a reinstall or a
  new device cannot compare identity without downloading everything, and is
  more prone to false conflicts. Rejected as the primary mechanism; the local
  base is still the ancestry record.

### 6.3 Credentials

- **(A) Paste R2 S3 API token; sign requests in-plugin with SigV4. — Chosen.**
  The only realistic path: R2 object access uses S3 access keys, and
  Cloudflare OAuth tokens cannot sign S3 requests.
- **(B) Cloudflare OAuth** would require embedding a client secret (forbidden
  for a plugin) and still wouldn't sign S3 requests. Rejected.

## 7. Resolved decisions (from the conversation)

- The reason to build this is **capacity** (GitHub's 1 GB limit), so large
  attachments are first-class: multipart upload, ranged download.
- **Multi-device, multi-OS is first-class**, and the design must not "tangle".
- Conflicts are **file-level**, not line-level (object storage has no merge).
- Direct borrow from the field: **base journal**, **content hashes over
  mtime**, **ETag as a cheap token**, **edit↔delete asymmetry is always a
  conflict**, and the LiveSync rule *"when in doubt, ask the user."*
- Display name **"Cloudflare R2 Vault Sync"**, source repo
  **`obsidian-cloudflare-r2sync`**.
- README in **English**.

## 8. Calls made by the builder (check these)

- **Plugin id** `cloudflare-vault-sync` (repo is `obsidian-cloudflare-r2sync`).
- **Anonymous credentials** (no sign-up), matching the sibling plugin; no
  telemetry.
- **Base journal location:** a separate local file
  `<configDir>/plugins/cloudflare-vault-sync/journal.json`, written through
  `app.vault.adapter` (never indexed as a vault file, always excluded). Settings
  stay in `data.json`. Rationale: keeps the (potentially large) per-file base
  out of `data.json`, avoids IndexedDB migrations, works everywhere.
- **Object layout in the bucket:** vault files at `<prefix>/<path>`; plugin
  bookkeeping under a reserved `<prefix>/.r2sync/` prefix that is excluded from
  file sync (`tomb/…` only).
- **Per-object custom metadata** (lowercase keys, set on every upload):
  `r2sync-v` (schema), `r2sync-fp` (SHA-256 hex of plaintext), `r2sync-mtime`
  (epoch ms), `r2sync-device` (device id). Read back via `HeadObject` only when
  the LIST ETag/size fast path is ambiguous.
- **Conflict copy naming:** `"<name> (conflict from <device> <YYYY-MM-DD>).<ext>"`,
  created by the **Keep both** action; local file keeps its path otherwise.
- **Uploads:** a single `PutObject` within a configurable **maximum upload size**
  (default 256 MiB); larger files are **skipped with a warning**. Obsidian's
  `DataAdapter` can only read a whole file (`readBinary`) — there is no local
  range read — so a device cannot stream a local file out, and buffering
  gigabytes on mobile is not viable. R2's single-request limit is 5 GiB;
  multipart is deferred (see §14).
- **Downloads:** objects at or above a threshold (default 64 MiB) are fetched in
  **16 MiB ranges** and appended with `DataAdapter.appendBinary` (Obsidian
  ≥ 1.12.3), so a large download never holds the whole file in memory.
- **Tombstones** under `<prefix>/.r2sync/tomb/<sha1(path)>.json`:
  `{path, deletedAt, device}`. Written when a sync deletes a remote object.
  Pruned when the path is re-uploaded and during a periodic maintenance pass
  (older than 180 days). Purpose: stop a freshly-installed device from
  resurrecting an old file. See §10.5.
- **Conditional writes:** `PutObject` uses `If-Match` (the ETag observed while
  planning) or `If-None-Match: *` (no object observed). A `412` aborts that
  path and requeues a re-plan instead of overwriting a concurrent writer.
  Confirmed supported by R2 (`If-Match`/`If-None-Match` on `PutObject` →
  `412 PreconditionFailed`; same headers on `CreateMultipartUpload` and
  `CompleteMultipartUpload`). No global remote lock in v1 (a lease is deferred;
  see §14).
- **Conflict strategy setting** defaults to **`ask`**; `newer-wins` /
  `local-wins` / `remote-wins` / `keep-both` are offered for unattended setups.
- **Multi-vault sharing of one bucket** is supported through the **prefix**
  setting (default: `vaultNameToPrefix(vault name)`), not required to be empty.
- **OS junk and config**: reuse the sibling plugin's defaults but also always
  exclude the plugin's own `data.json` **and** `journal.json`, and the
  `.r2sync/` key prefix.

## 9. Architecture

```
src/
  main.ts                 # plugin entry: wiring, events, ribbon, commands
  constants.ts            # plugin id/name, defaults, reserved prefixes
  types.ts                # settings + domain types
  crypto/hash.ts          # SHA-256 / HMAC-SHA256 (WebCrypto, hash-wasm fallback)
  crypto/hex.ts           # byte/hex helpers
  r2/endpoint.ts          # endpoint/url construction, path vs virtual-hosted
  r2/sigv4.ts             # AWS Signature V4 (canonical request, string to sign)
  r2/client.ts            # S3 ops: list, head, get, getRange, put, delete,
                          #   multipart create/upload/complete, conditional puts
  r2/errors.ts            # typed errors incl. PreconditionFailed(412), NoSuchKey
  sync/planner.ts         # pure three-way decision table (no I/O)
  sync/fingerprint.ts     # file -> {sha256, size, mtime}
  sync/journal.ts         # local base persistence + conflict records
  sync/tombstones.ts      # remote tombstone read/write/prune
  sync/engine.ts          # orchestrates plan -> execute; conflict handling
  sync/queue.ts           # debounce + mutex (reused from sibling plugin)
  ui/settings-tab.ts           # connection, sync options, test, run
  ui/conflict-modal.ts         # side-by-side + Keep device/remote/both/open
  ui/status-bar.ts             # status indicator (reused)
  util/exclude.ts              # glob matching + defaults (reused)
  util/path-safety.ts          # case/Windows/Unicode guards (reused)
  util/vault-name.ts           # vault name -> default prefix
docs/superpowers/specs/...     # this document
tests/                         # vitest unit tests
manifest.json, versions.json, styles.css
package.json, tsconfig.json, esbuild.config.mjs, vitest.config.ts
.github/workflows/release.yml
README.md, LICENSE
```

### 9.1 Module responsibilities

- **crypto/hash.ts** — `sha256Hex(bytes|string)` and `hmacSha256(key, data)`.
  Prefer `crypto.subtle`; fall back to `hash-wasm`. Needed by both SigV4 and
  content fingerprinting.
- **r2/endpoint.ts** — build scheme/host/path for a request. Virtual-hosted
  (`https://<bucket>.<accountId>.r2.cloudflarestorage.com/<key>`) by default;
  path-style (`https://<host>/<bucket>/<key>`) when overridden.
- **r2/sigv4.ts** — canonical request → string-to-sign → signing key →
  `Authorization`. Signs `host` and `x-amz-*` headers plus the payload hash
  (`x-amz-content-sha256`). Verified against published AWS SigV4 test vectors.
- **r2/client.ts** — thin, typed wrapper over `requestUrl`. All calls take the
  settings-derived `R2Config`. Exposes `listObjects(prefix, token)`,
  `headObject(key)`, `getObject(key)`, `getRange(key, start, end)`,
  `putObject(key, body, meta, {ifMatch?, ifNoneMatch?})`,
  `deleteObject(key, {ifMatch?})`, and multipart equivalents.
- **sync/planner.ts** — the pure three-way decision table (§10.2). Input is
  `{path, local, remote, base, fingerprints}`; output is a `SyncPlanItem`
  (`upload | download | delete-local | delete-remote | adopt | conflict |
  forget | skip`) with a human-readable reason. No I/O, fully unit-tested.
- **sync/fingerprint.ts** — read a vault file through the adapter, compute
  SHA-256, return `{fp, size, mtime}`.
- **sync/journal.ts** — `Journal` = `{version, files: Record<path,
  {fp, etag, size, mtime, device, syncedAt}>}` plus `conflicts` (unresolved
  records that survive restart). Load/save atomically to the local journal
  file.
- **sync/tombstones.ts** — read the `tomb/` listing for a sync; write a
  tombstone on remote deletion; prune.
- **sync/engine.ts** — the orchestrator: scan local (minus excludes) → list
  remote (minus reserved prefixes) → resolve remote identity (ETag fast path,
  else HEAD) → plan → execute non-conflicting actions with conditional writes
  → update the journal → surface conflicts. Serialised by `SyncQueue`.
- **ui/settings-tab.ts** — declarative settings (searchable), same shape as the
  sibling plugin: connection block (Account ID, bucket, prefix, Access Key,
  Secret Key, region, advanced endpoint), **Test connection**, **Disconnect**,
  sync schedule, what to sync, and a manual **Sync now**.

### 9.2 Settings model

```
accountId: string
bucket: string
prefix: string                // default vaultNameToPrefix(vault name)
accessKeyId: string
secretAccessKey: string       // LOCAL ONLY, never synced
region: string                // "auto" for R2
endpoint: string              // advanced override; default "" -> derived
pathStyle: boolean            // advanced; default false
deviceId: string              // per-device uid, generated once
autoSync: boolean             // default true
syncOnStartup: boolean        // default true
syncIntervalMs: number        // change debounce, default 3000
syncIntervalMinutes: number   // periodic, default 5 (0 = off)
syncOnFocus: boolean          // default true
excludePatterns: string[]
includeConfigDir: boolean     // default false
conflictStrategy: "ask" | "newer-wins" | "local-wins" | "remote-wins" | "keep-both"
lastSyncTime: number
```

## 10. Behavior

### 10.1 Connection and first sync

1. Settings → fill Account ID, bucket, prefix, keys, region → **Test
   connection** runs a `ListObjectsV2` (`max-keys=1`) and reports OK / a typed
   error (bad key, missing bucket, DNS, forbidden).
2. First sync against a bucket that already holds objects: every remote path
   with no local base is classified `R+`. If the same path also exists locally
   with **different** content, it becomes a **conflict**, never a download over
   the local file. If content matches, it is adopted (no transfer). Remote-only
   paths download; local-only paths upload.
3. Nothing is written until a pre-flight plan is computed, so a user can see
   what the first sync would do (conflicts surface through the conflict modal
   before any transfer of the conflicting path).

### 10.2 Three-way decision table (`sync/planner.ts`)

Per path, relative to the local base (`journal`):

- Local: `L0` absent · `L+` exists, no base · `L=` matches base fp · `LΔ`
  differs from base fp.
- Remote: `R0` absent · `R+` exists, no base · `R=` unchanged · `RΔ` changed.

**No baseline:**

| Local | Remote | Action |
|-------|--------|--------|
| L0 | R0 | skip |
| L+ | R0 | upload |
| L0 | R+ | download |
| L+ | R+ | same fp → adopt · else → **conflict(both)** |

**With baseline:**

| Local | Remote | Action |
|-------|--------|--------|
| L= | R= | skip |
| LΔ | R= | upload |
| L= | RΔ | download |
| LΔ | RΔ | same fp → adopt · else → **conflict(both)** |
| L0 | R= | delete-remote |
| L= | R0 | delete-local |
| L0 | R0 | forget baseline |
| LΔ | R0 | **conflict(local-only)** — local edited, remote gone |
| L0 | RΔ | **conflict(remote-only)** — local gone, remote edited |

**Remote-change detection (fast path):** if the listed `ETag` and size equal the
base entry's, the object is unchanged (`R=`). Otherwise `HeadObject` to read
`r2sync-fp`; equal to base fp → unchanged, only refresh the stored ETag; else
`RΔ`. ETag is a revision token, never content identity.

### 10.3 Ongoing sync cycle

`scan local → list remote → resolve identity → plan → execute → journal`.

- Non-conflicting actions run in a safe order: deletes of remote-only, then
  downloads, then uploads, then local deletes — so a path recreated by the user
  is not clobbered mid-run.
- Every upload carries the custom metadata and a conditional header; a `412`
  means another device wrote first → requeue that path and re-plan (bounded
  retry, default 3).
- After a successful run the journal is updated with the new `{fp, etag, size,
  mtime, device, syncedAt}` for every touched path.
- Triggers mirror the sibling plugin: change debounce (`syncIntervalMs`),
  periodic timer (`syncIntervalMinutes`), on startup, on focus/resume, manual
  (ribbon, status bar, command palette), and flush on unload.

### 10.4 Conflicts

- A conflict is a path where both sides changed, or one side changed and the
  other deleted it.
- Default strategy `ask` opens the **conflict modal**, one file at a time:
  side-by-side text diff (reuse `conflict-diff`), plus file size/mtime, with
  **Keep this device**, **Keep remote**, **Keep both**, **Open file**.
- **Edit↔delete conflicts** (`conflict(local-only)` / `conflict(remote-only)`)
  have only one side to show. The modal names the situation — *"This device was
  edited, but the remote copy was deleted"* — and offers **Keep this device**
  (re-upload) / **Accept deletion**; there is no diff and no *Keep both*.
- **Keep both** writes the losing side next to the winner as
  `"<name> (conflict from <device> <YYYY-MM-DD>).<ext>"`, then records base
  entries for both paths so the copy syncs like any other file.
- A conflict where both sides changed but the **fingerprints are equal** is
  auto-adopted (no modal).
- Resolution writes the chosen bytes (or the conflict copy), updates the
  journal for all resulting paths, then the pending queue resumes.
- Unresolved conflicts are persisted in the journal so they survive restart,
  and auto-sync pauses (`⚠ Needs review`) until they are resolved — same
  contract as the sibling plugin.
- Non-`ask` strategies resolve automatically (e.g. `newer-wins` compares the
  recorded mtimes) and are documented as "may discard one side".

### 10.5 Deletions and tombstones

- A remote `DeleteObject` also writes a tombstone
  `<prefix>/.r2sync/tomb/<sha1(path)>.json` = `{path, deletedAt, device}`.
- During a sync, the `tomb/` listing is read. A path with **no local base** but
  a tombstone **and** an existing local file is a **conflict(remote-only)** —
  the user decides to keep or delete it. This is the one thing that stops a
  fresh install from resurrecting an old file, and it never deletes silently.
- A path re-uploaded clears its tombstone; a maintenance pass prunes tombstones
  older than 180 days.

### 10.6 Ribbon and status

- Ribbon `refresh-cw` → manual sync; classes `is-syncing` / `is-error` /
  `is-conflict`; tooltip shows the last sync time.
- Status bar mirrors: `✓ Up to date`, `Checking R2…`, `Uploading…`,
  `⚠ Needs review`, `✗ Sync failed`.

## 11. Error handling and edge cases

- **Auth failure (403 / SignatureDoesNotMatch)** → clear message + pointer to
  the credential fields; stop auto-sync until fixed.
- **Offline / DNS / timeout** → non-blocking notice, error state, retried on
  the next trigger; local edits are never lost (always on disk).
- **412 Precondition Failed** → another device wrote first; requeue and re-plan.
- **Missing bucket / wrong region** → typed message from `Test connection`.
- **A path that cannot sync across platforms** → skipped with a warning, never
  aborts the run (reuse `path-safety`).
- **Files above the configured maximum upload size** (default 256 MiB) are
  **skipped with a warning** and never fail the run; the status returns to idle
  and the paths are listed once, like the `path-safety` skips. This is a shared
  platform limit (no local range read), not a bug.
- **Empty vault / empty bucket** → the first run uploads / downloads normally.
- **Hashing cost:** local file content is read whole (`readBinary`), so a local
  hash buffers the file; `crypto.subtle.digest` is one-shot, so the local hash
  is one call over that buffer. Remote objects can be ranged, so a remote hash
  streams with `hash-wasm`'s incremental SHA-256 when a full download is not
  already happening.
- **Prefix / bucket change** → the journal stores a **destination fingerprint**
  (`sha256(endpoint|bucket|prefix)`). On mismatch the plugin warns and starts a
  fresh base rather than cross-applying a stale one, so the first sync against a
  new destination re-adopts safely (remote = `R+`, local = `L+`, differing
  content becomes a conflict, never an overwrite).

## 12. Cross-platform correctness (the "tangling" guarantees)

The same rules the sibling plugin earned, re-applied on object storage:

1. **Content, not clock.** Identity is SHA-256; mtime is a hint only. No
   cross-device time ordering is trusted to decide winners.
2. **A per-file ancestor.** Without it there is no way to tell "changed" from
   "never synced"; every device keeps its own base.
3. **ETag is a token, not identity.** Used to skip HEADs, never to prove
   content equality across encryption or multipart.
4. **Content identity on the object** (`r2sync-fp`) so a new or reinstalled
   device can compare without downloading.
5. **Edit↔delete asymmetry is a conflict**, always.
6. **OS junk excluded** (`.DS_Store`, `._*`, `Thumbs.db`, `desktop.ini`, `*.tmp`,
   `.trash/`, `.Trash/`); **config folder excluded by default**.
7. **Path safety:** case-only collisions, Windows-invalid names, non-NFC names
   skipped with a warning.
8. **Byte-preserving.** No line-ending rewriting, no `Buffer` decode of binary
   payloads.
9. **Conditional writes** so a concurrent writer aborts a stale upload instead
   of overwriting it.
10. **Tombstones** so deletions do not silently reverse on a fresh device.

## 13. Security and privacy

- Credentials live only in `data.json` on each device and are never uploaded
  (the plugin's own `data.json` and `journal.json` are always excluded).
- Network destinations: the configured R2 endpoint only. No telemetry, no
  third-party, no update server.
- All calls use `requestUrl`, so the bucket needs no CORS rule and the Secret
  Access Key never leaves the device.
- README documents how to rotate/revoke an R2 API token and the exact endpoints
  used.

## 14. What's left to the builder

- Exact SigV4 header set and the pure-JS fallback wiring.
- Exact journal file format/versioning and the destination fingerprint record.
- Multipart upload (for files beyond the max upload size / resumable uploads) —
  deferred; needs a local range-read that Obsidian does not expose today.
- The default maximum upload size and the ranged-download threshold values.
- Retry/backoff parameters.
- Precise conflict-copy naming (date format, collision with an existing name).
- Optional remote **lease lock** for bulk/first adoption (deferred; only if
  testing shows conditional writes are insufficient).
- Whether to offer a "dry run" preview of a plan before applying it.
- Release workflow specifics (tag = `manifest.json` version, `versions.json`).

## 15. Prior art surveyed (why this shape)

| Plugin | Base / ancestor | Content identity | Deletes | Conflicts | Remote metadata |
|---|---|---|---|---|---|
| **Remotely Save** (v3) | local previous-sync history | mtime/size (+opt. hash) | base-based | default keep-newer (PRO: line merge) | **none** (dropped in v3) |
| **Self-hosted LiveSync** | CouchDB revision tree | SHA-256 chunks | tombstones | conservative 3-way text merge, else ask | revision DB |
| **s3-sync** (sipamungkas) | local `lastSyncedHash`+`remoteETag` | SHA-256 | base-based | modal: keep mine/theirs/both | none |
| **obsidian-s3-sync-and-backup** (sathinduga) | IndexedDB journal | SHA-256 in S3 custom metadata; ETag fast path | tombstones/absence | `LOCAL_`/`REMOTE_` copies | per-object metadata |
| **obsidian-aws-s3-sync** (daaru00) | none (2-way) | MD5 | weak | user picks direction | none |

The chosen design is closest to **sathinduga** (three-way table, per-object
fingerprint metadata, ETag fast path) plus **LiveSync's** "ask when in doubt"
conflict principle, with the base kept **local** as `remotely-save` does.

## 16. Testing / verification

- `npx tsc --noEmit` clean; `vitest` for pure logic:
  - SigV4 against published AWS test vectors (signing key + Authorization).
  - The decision table (every `L×R×baseline` cell).
  - Journal load/save/versioning and destination-fingerprint mismatch.
  - Tombstone write/prune and the "no baseline + tombstone + local file" →
    conflict rule.
  - Exclusions, path safety, conflict diff, `vaultNameToPrefix`.
- Manual E2E on desktop then mobile:
  1. New bucket + populated vault → first upload.
  2. Second device, empty vault → download; edit on A → appears on B.
  3. Rename + delete → reflected; tombstone written.
  4. Two-device same-file offline edit → conflict modal → resolve → converge.
  5. Reinstall/wipe device → old deleted file is not resurrected silently.
  6. A large attachment (≥ 64 MiB) uploads via multipart and downloads via
     ranged GET without memory blow-up.
  7. `412` race recovers via re-plan.
  8. `main.js` loads in Obsidian with no console errors.

## 17. Resolved with the human (2026-12-08)

- **Publish to the community plugin store:** yes; README in English, release
  workflow mirrors the sibling plugin.
- **End-to-end encryption:** out of scope for v1.
- One bucket + prefix per vault (multiple vaults share a bucket via prefix).

No open questions remain.
