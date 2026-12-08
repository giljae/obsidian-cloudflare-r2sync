# Cloudflare R2 Vault Sync — manual end-to-end checklist

Run after every release candidate, on desktop first, then on a mobile device.
Prerequisites: an R2 bucket, an R2 API token with **Object Read & Write**, and
two devices (one may be a second vault folder).

## Setup
1. Create the bucket and the API token in the Cloudflare dashboard.
2. On device A, install the plugin, set Account ID / Bucket / Prefix / Access
   Key ID / Secret Access Key / Region (`auto`).
3. Press **Test connection** → expect `Connected to <bucket>.`

## Cases
- [ ] **First push** — a populated vault against an empty bucket uploads every
      syncable file; the status bar returns to `✓ Up to date`.
- [ ] **Second device** — an empty vault with the same bucket + prefix
      downloads the notes; the Obsidian welcome note is uploaded afterwards.
- [ ] **Edit propagation** — edit on A, wait for the debounce; the change
      appears on B after its periodic/focus sync.
- [ ] **Rename + delete** — rename and delete files on A; B reflects both; a
      tombstone object appears under `<prefix>/.r2sync/tomb/`.
- [ ] **Two-device offline edit** — edit the same file on A and B while both are
      offline, then sync both; the conflict modal lists the file; resolve it;
      both devices converge.
- [ ] **Wipe / reinstall** — delete the plugin state (or reinstall) on B while
      its vault still holds a file A has since deleted; the next sync shows a
      conflict and does **not** silently resurrect or delete the file.
- [ ] **Large attachment (≥ 64 MiB)** — a large file downloads in ranges without
      exhausting memory on mobile.
- [ ] **Oversize file (> max upload size)** — a file above the configured max is
      skipped with a warning; the rest of the sync succeeds.
- [ ] **Upload race (412)** — with two devices syncing at once, a rejected
      conditional upload recovers by re-planning; no note is overwritten.
- [ ] **Case-only collision** — two files differing only by letter case are
      skipped with a warning on every device.
- [ ] **Binary round-trip** — a PNG/PDF edited nowhere is byte-identical after a
      delete-and-download cycle.
- [ ] **Config not synced** — `.obsidian/` is not uploaded by default
      (`includeConfigDir` off).
- [ ] **Secrets stay local** — `data.json` and `journal.json` never appear in
      the bucket.
- [ ] **Load** — `main.js`, `manifest.json`, `styles.css` load in Obsidian with
      no console errors (desktop and mobile).

## 0.2.0 additions
- [ ] **Setup guide** opens automatically on the first run with no credentials,
      once, and from the **Setup guide** button afterwards.
- [ ] **First-sync preview** shows upload/download/conflict counts; **Cancel**
      leaves the bucket and vault untouched; **Sync now** proceeds.
- [ ] **Progress** — the status bar shows `Syncing N/M` during a large first sync.
- [ ] **Editable settings** — a wrong Secret Key can be fixed without
      disconnecting.
- [ ] **Conflict diff** — a text conflict shows changed lines, sizes/times, and
      **Open file**; a binary conflict shows the binary note, not a blank box.
- [ ] **Transient failure** — a simulated `5xx`/network drop recovers via retry.
- [ ] **Status dialog** — **Show sync status** lists the last sync, the last
      error, and skipped files, and **Retry** runs a sync.
- [ ] **Destination warning** — changing the bucket/prefix shows the fresh-base
      warning in settings.
