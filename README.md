# Cloudflare R2 Sync

> Sync your Obsidian vault across **your own** Cloudflare R2 bucket.
> No subscription, no server, no account with us — just your notes in storage you
> control. Works on **Windows, macOS, Linux, Android and iOS**.

Cloudflare R2 Sync keeps every device in step through a bucket you own. You don't
need to know anything about object storage: create a bucket, make an R2 API
token, paste four values into the plugin, and it does the rest. It is built for
vaults that grow past GitHub's ~1 GB repository limit — images, PDFs and audio
are first-class.

---

## Why R2, and why it's private

- Your notes live in **your own bucket**, and only your R2 credentials can reach
  it. No middleman server ever sees them.
- The plugin talks **only** to the R2 endpoint you configure, directly from your
  device. There is no telemetry and no analytics.
- The only thing stored by the plugin is your R2 credentials, kept in Obsidian's
  local plugin data on each device. They are never uploaded.

```
   Your Cloudflare account
        │
        └── R2 bucket  "my-notes"
              ├── personal/        ← Vault 1 (prefix)
              └── work/            ← Vault 2 (prefix)

   Windows ─┐
   macOS    │
   Linux    ├──▶  the same bucket + prefix  ──▶  all devices in step
   Android  │
   iOS      ┘
```

The **whole vault** is the local side (vault root ↔ the prefix you choose).
Devices pair by choosing the **same bucket and prefix**; the vault names do not
need to match.

---

## Requirements

- Obsidian **1.13.0 or later**.
- A **Cloudflare account** and an **R2 bucket**.
- An **R2 API token** with **Object Read & Write** for that bucket.
- An internet connection — offline edits are synced when you are back online.

---

## Quick start

1. In the Cloudflare dashboard, open **R2** and **Create bucket**. Give it a
   name; the default settings are fine.
2. Create an **R2 API token**: **R2 → API → Manage API tokens → Create API
   token**, permission **Object Read & Write**, scoped to your bucket. Copy the
   **Access Key ID** and **Secret Access Key** (the secret is shown once).
3. In Obsidian, open **Settings → Cloudflare R2 Sync** and fill in **Account
   ID**, **Bucket**, **Prefix**, **Access Key ID**, **Secret Access Key**, and
   **Region** (`auto`). The **Account ID** is shown in the dashboard's R2
   overview and in the endpoint URL.
4. Press **Test connection**. You should see `Connected to <bucket>.`
5. Done. The plugin uploads your vault and keeps it in sync from then on.

To use the same notes on another device, install the plugin there and enter the
**same Account ID, bucket and prefix**.

> **Prefix.** The prefix is the folder inside the bucket reserved for this vault.
> It defaults to a slug of the vault name (`My Notes` → `my-notes`). Two vaults
> can share one bucket by using different prefixes.

---

## Installation

### Community plugins (recommended)

Once published: **Settings → Community plugins → Browse**, search for
**Cloudflare R2 Sync**, **Install**, then **Enable**.

### BRAT (install from this repository)

1. Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin.
2. BRAT settings → **Add Beta Plugin** → paste this repository's URL.
3. Enable **Cloudflare R2 Sync**.

### Manual

1. Download `main.js`, `manifest.json` and `styles.css` from the latest release.
2. Copy them into `<vault>/.obsidian/plugins/cloudflare-r2-sync/`.
3. Enable **Cloudflare R2 Sync** under **Settings → Community plugins**.

---

## How syncing works

Every sync compares three things for each file: **your device**, **the bucket**,
and the **last-synced state** kept locally. Files are identified by a SHA-256
hash of their bytes — never by timestamp — so different operating systems and
clocks cannot cause churn.

| Your device | The bucket | What happens |
|---|---|---|
| New file | — | Uploaded |
| — | New file | Downloaded |
| Changed | Unchanged | Uploaded |
| Unchanged | Changed | Downloaded |
| Deleted | Unchanged | Deleted in the bucket |
| Unchanged | Deleted | Deleted on your device |
| Changed | Changed | **Conflict** — you choose |
| Changed | Deleted (or the reverse) | **Conflict** — you choose |

When a file is deleted, a small **tombstone** is recorded so a freshly-installed
device never silently brings it back: it is shown as a conflict instead.

Two devices pushing at the same moment are handled with conditional writes — a
rejected upload is re-planned, never forced over the other device's change.

### Conflicts

A conflict opens a dialog, one file at a time, with both versions side by side:

| Situation | Choices |
|---|---|
| Both sides changed | **Keep this device** · **Keep remote** · **Keep both** |
| This device changed, remote deleted | **Keep this device** · **Accept deletion** |
| Remote changed, this device deleted | **Keep remote** · **Accept deletion** |

**Keep both** saves the version it would otherwise discard next to the other as
`"<name> (conflict from <device> <date>).<ext>"`, so nothing is lost. Until every
conflict is resolved, nothing is pushed and auto-sync pauses
(`⚠ Needs review`); the pending conflicts survive a restart.

### What triggers a sync

| Event | What happens |
|---|---|
| You edit a file | Changes sync after a short debounce (default 3 s) |
| You open Obsidian | A full sync runs (unless **Sync on startup** is off) |
| The window regains focus | Remote changes are pulled |
| A background timer fires | A full sync runs every 5 minutes by default |
| You close Obsidian | Pending changes are flushed |

Use the ribbon icon (`⟳`), the status bar, or the command **Cloudflare R2 Sync:
Sync vault now**.

---

## Large files and storage limits

- **Downloads** of files 64 MiB and larger are fetched in 16 MiB ranges, so a
  big attachment never fills memory — important on phones.
- **Uploads** up to the configured **Max upload size** (default 256 MiB) are
  allowed; larger files are **skipped with a warning** and the rest of the sync
  continues. This is a platform limit: Obsidian can only read a whole local file
  at once, and uploading gigabytes from a phone is not reliable.
- R2's free tier includes 10 GB of storage and there are no egress fees. You pay
  Cloudflare directly for anything beyond the free tier.

---

## Cross-platform behavior

The same vault is edited on five operating systems, and most syncing trouble
comes from them rather than the sync engine. The plugin handles the common cases:

- **OS housekeeping files are ignored** — `.DS_Store`, `._*`, `Thumbs.db`,
  `desktop.ini`, `*.tmp`, `.trash/`.
- **Obsidian's config folder is not synced by default** (device-specific). Turn
  on **Include Obsidian config** if you want it; the plugin's own settings and
  journal stay out either way.
- **Files that cannot exist on another platform** — names with `: ? * < > |`,
  reserved Windows names, a name that differs only by letter case, or an unusual
  Unicode form — are **skipped with a warning** instead of breaking the sync.
- **Byte-preserving.** Files are copied exactly; line endings are never
  rewritten, so attachments cannot be corrupted.

---

## Settings reference

| Setting | Default | What it does |
|---|---|---|
| Account ID | — | Your Cloudflare account id |
| Bucket | — | The R2 bucket for this vault |
| Prefix | vault slug | Folder inside the bucket reserved for this vault |
| Access Key ID | — | From an R2 API token (Object Read & Write) |
| Secret Access Key | — | Stored only on this device; never uploaded |
| Region | `auto` | Use `auto` for R2 |
| Endpoint override | — | Advanced; for non-R2 S3-compatible servers |
| Path-style access | Off | Advanced; required by some servers (e.g. MinIO) |
| Auto-sync on change | On | Sync shortly after you edit a file |
| Sync on startup | On | Run a full sync when Obsidian opens |
| Sync debounce (ms) | 3000 | How long to wait after the last edit |
| Periodic sync (minutes) | 5 | Full sync on a timer; `0` turns it off |
| Sync on focus | On | Pull remote changes when the window regains focus |
| Excluded patterns | Built-in defaults | One glob per line; matching paths never sync |
| Include Obsidian config | Off | Also sync the config folder |
| Max upload size (MiB) | 256 | Files larger than this are skipped |

Patterns are simple globs where `*` matches any characters (including `/`). The
plugin's own `data.json` and journal file are **always** excluded.

---

## Troubleshooting

**"Connected to …" fails with a signature error** — R2 rejected the request
signature. Re-check the **Secret Access Key** (it is shown only once) and use
**Region `auto`**.

**"Bucket not found"** — Check the **bucket name** and **Account ID**. The
bucket must exist before the first sync.

**"Access denied"** — The API token lacks **Object Read & Write** for this
bucket, or is scoped to a different bucket.

**"Another device changed this object first; it will be retried."** — A normal
upload race between two devices; the sync re-plans automatically. If it keeps
happening, sync the devices one at a time.

**A file didn't sync, with a warning** — The path cannot exist on another
platform (illegal characters, a reserved Windows name, a case-only collision, or
an unusual Unicode form). Rename it and sync again.

**A large file was skipped** — It is above **Max upload size**. Raise the limit
if your device has the memory for it.

**A conflict keeps coming back after a reinstall** — This is intentional: the
plugin remembers remote deletions and asks before restoring a file. Choose
**Accept deletion** or **Keep this device** once.

**`.r2sync/` appears in my bucket** — That is the plugin's bookkeeping
(tombstones). It is never treated as a note.

---

## Privacy and network use

| Destination | Purpose |
|---|---|
| `https://<account>.r2.cloudflarestorage.com` | List, download, upload and delete objects |

All requests go through Obsidian's own HTTP client, so **no bucket CORS
configuration is needed**. No analytics, telemetry, or third-party servers are
used.

**Your credentials** are stored only in Obsidian's local plugin data
(`.obsidian/plugins/cloudflare-r2-sync/data.json`) on each device and are never
uploaded (the config folder is excluded by default). **To revoke access:**
Cloudflare dashboard → **R2 → API → Manage API tokens** → delete the token.

**Never run two sync solutions on the same vault at once.**

---

## Build from source

Only needed to modify or rebuild the plugin.

Prerequisites: Node.js 20+ and npm.

```bash
git clone <this-repo-url> obsidian-cloudflare-r2sync
cd obsidian-cloudflare-r2sync
npm install
npm run dev      # watch mode → main.js
npm run build    # production build → main.js
npm test         # unit tests (vitest)
npx tsc --noEmit # type check
```

To test in a vault, copy `main.js`, `manifest.json` and `styles.css` into
`<vault>/.obsidian/plugins/cloudflare-r2-sync/`, then enable the plugin.

### Releasing

Tag exactly the version in `manifest.json` (no `v` prefix), add that version to
`versions.json`, and push the tag. The release workflow builds and attaches
`main.js`, `manifest.json` and `styles.css`.

---

## License

MIT. See [LICENSE](LICENSE).
