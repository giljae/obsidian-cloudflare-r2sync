# Changelog

## 0.2.6

- **Fixed the first sync into an empty vault failing with `ENOENT`.** Downloads
  now create the folder a file needs before writing it. Obsidian's adapter does
  not create parent folders, so a remote note in a subfolder (for example
  `Attatchments/report.pdf`) aborted the sync on a device that did not have that
  folder yet — an existing vault hid the bug because its folders already
  existed.

## 0.2.5

- Removed a redundant type assertion flagged by the Community directory review.

## 0.2.4

- Addressed Community directory review warnings: use `window` timers and
  `window.crypto` for popout-window compatibility, plus small type cleanups.

## 0.2.3

- Changed the plugin **id** to `cloudflare-vault-sync`. The Community directory
  requires an id of lowercase letters and hyphens only (the previous
  `cloudflare-r2-sync` contained a digit). The display name stays **Cloudflare R2
  Vault Sync**.

## 0.2.2

- Renamed the plugin to **Cloudflare R2 Vault Sync** (the display name
  "Cloudflare R2 Sync" was already used by another community plugin). The plugin
  **id `cloudflare-vault-sync` is unchanged**, so existing settings and installations
  keep working.

## 0.2.1

Fixes found while testing against a real R2 bucket:

- **Secret Access Key** is read from Obsidian's secret store instead of being
  used as a raw value.
- The sync **engine rebuilds** when the connection settings change, so a new key
  or bucket takes effect without a restart.
- **Filenames containing `' ( ) ! *`** sign correctly (RFC 3986
  percent-encoding).
- **The first sync no longer reports identical files as conflicts** — the remote
  fingerprint is read, so matching files are adopted.
- Fewer remote `HEAD` requests on the first check, with status feedback while it
  runs.
- **Repeated sync clicks coalesce** into one run, and a hung preview times out
  instead of blocking every later attempt.
- The ribbon icon is a distinct **cloud** icon.

## 0.2.0

- **Setup guide** — step-by-step R2 bucket and API-token instructions, opened
  automatically the first time the plugin runs.
- **First-sync preview** — see what will upload, download, and conflict before
  anything is written; nothing happens until you press **Sync now**.
- **Progress** — the status bar shows `Syncing N/M` during a long first sync.
- **Always-editable settings** — a wrong key or a new bucket no longer forces a
  disconnect and re-entry.
- **Better conflict dialog** — a line diff, **Open file**, sizes and times, and a
  clear note for binary files.
- **Sync status dialog** — the last sync, the last error, skipped files, and a
  **Retry** button.
- **Retries** — transient network and `5xx`/`429` failures are retried with
  backoff instead of failing the sync.

## 0.1.0

- Initial release: three-way, never-silently-overwrite sync of a vault to a
  Cloudflare R2 bucket.
