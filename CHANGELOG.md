# Changelog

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
