# Cloudflare R2 Vault Sync

**Sync your Obsidian vault across all your devices through a Cloudflare R2 bucket
you own.** No subscription, no server, no account with us — just your notes in
storage you control. Works on **Windows, macOS, Linux, Android and iOS**, and is
built for vaults with lots of attachments.

![The settings panel](./docs/mockups/settings.svg)

<!-- Real screenshot slot (author): replace with docs/screenshots/settings.png
![Settings](./docs/screenshots/settings.png) -->

---

## Is this for you?

Use Cloudflare R2 Vault Sync if you want:

- to keep your vault in **your own storage** without paying for a sync service;
- to sync **images, PDFs and audio** without hitting a repository size limit;
- to never have a file silently overwritten — conflicts are always shown to you.

You need a **Cloudflare account** (free) and about five minutes to create a
bucket and an API token. You do **not** need to know anything about S3, Git, or
the command line.

---

## Quick start

### 1. Create a bucket

In the [Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/r2), open
**R2** and click **Create bucket**. Give it a name (for example
`my-notes`); the defaults are fine. The free tier is plenty for notes and
attachments.

### 2. Create an R2 API token

Open **R2 → Overview → Account Details → Manage API Tokens**, then **Create
Account API token** (or **Create User API token**). Give it **Object Read &
Write** permission and scope it to your bucket. Copy the **Access Key ID** and the
**Secret Access Key** — the secret is shown only once.

> ⚠️ Use an **R2 API token**. A general **Cloudflare API token** (from *My
> Profile → API Tokens*) is not accepted by R2. Inside Obsidian, the plugin's
> **Setup guide** walks you through this with the same wording.

### 3. Install the plugin

- **Community plugins:** *Settings → Community plugins → Browse*, search for
  **Cloudflare R2 Vault Sync**, install and enable.
- **BRAT:** add this repository's URL in BRAT settings.
- **Manual:** copy `main.js`, `manifest.json` and `styles.css` from the latest
  release into `<vault>/.obsidian/plugins/cloudflare-vault-sync/`, then enable it.

### 4. Connect

Open **Settings → Cloudflare R2 Vault Sync** and fill in:

| Field | Where it comes from |
|---|---|
| **Account ID** | R2 overview → Account Details |
| **Bucket** | The bucket you created (`my-notes`) |
| **Prefix** | A folder inside the bucket for this vault (S3 "prefix"; defaults to the vault name) |
| **Access Key ID** | From the R2 API token (R2 → Manage API Tokens) |
| **Secret Access Key** | From the same R2 API token |
| **Region** | `auto` |

Press **Test connection**. When it says `Connected to my-notes`, you are set.

> The fields stay editable, so a typo never traps you — fix it and press **Test
> connection** again.

### 5. Preview and sync

Press **Sync now** (the ⟳ ribbon icon, the status bar, or the command palette).
Before anything is written, you will see a preview:

![Sync preview](./docs/mockups/first-sync.svg)

<!-- Real screenshot slot (author):
![Sync preview](./docs/screenshots/first-sync.png) -->

**Nothing is uploaded or downloaded until you press *Sync now*.** If some files
changed on two devices, they are listed as **conflicts** and left untouched.

To use the same notes on another device, install the plugin there and enter the
**same Account ID, bucket and prefix**.

---

## How syncing stays safe

Every sync compares three things for each file: **your device**, **the bucket**,
and the **last-synced state** kept locally. Files are identified by a hash of
their contents — never by timestamp — so different operating systems and clocks
cannot cause churn.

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

When a file is deleted, a small **tombstone** is recorded, so a freshly installed
device never quietly brings it back — it asks first.

### Resolving conflicts

![Conflict dialog](./docs/mockups/conflict.svg)

<!-- Real screenshot slot (author):
![Conflict](./docs/screenshots/conflict.png) -->

The dialog shows the changed lines, both versions with their sizes and times, and:

| Situation | Choices |
|---|---|
| Both sides changed | **Keep this device** · **Keep remote** · **Keep both** |
| This device changed, remote deleted | **Keep this device** · **Accept deletion** |
| Remote changed, this device deleted | **Keep remote** · **Accept deletion** |

**Keep both** saves the version it would otherwise drop next to the other as
`"<name> (conflict from <device> <date>).<ext>"`, so nothing is lost. **Open
file** opens it in a new tab so you can merge by hand. Until every conflict is
resolved, syncing pauses (`⚠ Needs review`) and the pending conflicts survive a
restart.

### When things go wrong

Every failure is kept in **Settings → Cloudflare R2 Vault Sync → Show status** (or the
command **Show sync status**): the last sync time, the last error, and any files
that were skipped. **Retry** runs a sync again. Transient network hiccups and
server errors are retried automatically.

---

## Settings reference

| Setting | Default | What it does |
|---|---|---|
| Account ID / Bucket / Prefix | — | Where this vault is stored |
| Access Key ID / Secret Access Key | — | Your R2 API token (kept only on this device) |
| Region | `auto` | Use `auto` for R2 |
| Endpoint override / Path-style | — | Advanced; for non-R2 S3-compatible servers |
| Auto-sync on change | On | Sync shortly after you edit a file |
| Sync on startup | On | Run a full sync when Obsidian opens |
| Sync debounce (ms) | 3000 | How long to wait after the last edit |
| Periodic sync (minutes) | 5 | Full sync on a timer; `0` turns it off |
| Sync on focus | On | Pull remote changes when the window regains focus |
| Excluded patterns | Built-in defaults | One glob per line; matching paths never sync |
| Include Obsidian config | Off | Also sync the config folder (device-specific) |
| Max upload size (MiB) | 256 | Files larger than this are skipped with a warning |

The plugin's own settings and journal are **always** excluded.

### Large files and cross-platform files

- **Downloads** of files 64 MiB and larger are fetched in ranges, so a big
  attachment never fills memory.
- **Uploads** above **Max upload size** are skipped with a warning; the rest of
  the sync continues.
- **OS housekeeping files** (`.DS_Store`, `Thumbs.db`, `desktop.ini`, `._*`) are
  ignored, and files whose names cannot exist on another platform are skipped
  with a warning rather than breaking the sync.
- Files are copied **byte for byte**; line endings are never rewritten.

---

## Troubleshooting

**“R2 rejected the request signature — check the Secret Access Key and Region.”**
Re-copy the **Secret Access Key** (it is shown only once) and use **Region
`auto`**.

**“Bucket not found — check the bucket name and Account ID.”** The bucket must
exist before the first sync; check both values.

**“Access denied — the R2 API token may lack Object Read & Write.”** Re-create the
token with **Object Read & Write** and scope it to this bucket.

**“Another device changed this object first; it will be retried.”** A normal
upload race between two devices; sync re-plans automatically. If it keeps
happening, sync one device at a time.

**A file didn't sync, with a warning.** Its name cannot exist on another platform
(illegal characters, a reserved Windows name, a case-only clash, or an unusual
Unicode form). Rename it and sync again.

**A large file was skipped.** It is above **Max upload size**. Raise the limit if
your device has the memory for it.

**A conflict keeps coming back after a reinstall.** Intentional: the plugin
remembers remote deletions and asks before restoring a file. Choose **Accept
deletion** or **Keep this device** once.

---

## Privacy and network use

- Your notes live in **your own bucket**; only your R2 credentials can reach them.
- The plugin talks **only** to the R2 endpoint you configure, through Obsidian's
  own HTTP client (so **no bucket CORS setup is needed**).
- **No telemetry, no analytics, no third-party servers.**
- Your credentials are stored only in Obsidian's local plugin data
  (`.obsidian/plugins/cloudflare-vault-sync/data.json`) and are never uploaded.
- **To revoke access:** Cloudflare dashboard → **R2 → API → Manage API tokens** →
  delete the token.

> Never run two sync solutions on the same vault at once.

---

## Build from source

Node.js 20+ and npm:

```bash
git clone <this-repo-url> obsidian-cloudflare-r2sync
cd obsidian-cloudflare-r2sync
npm install
npm run dev      # watch → main.js
npm run build    # production build
npm test         # unit tests
npx tsc --noEmit # type check
```

### Releasing

Tag exactly the version in `manifest.json` (no `v` prefix), add it to
`versions.json`, and push the tag — the workflow builds and attaches `main.js`,
`manifest.json` and `styles.css`.

---

## License

MIT. See [LICENSE](LICENSE).
