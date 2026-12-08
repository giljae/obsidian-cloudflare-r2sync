# Setting up Cloudflare R2 Sync

The plugin shows these steps in-app the first time it runs.

## 1. Create a bucket
In the [Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/r2), open
**R2** and **Create bucket**. The free tier is plenty for notes and attachments.

## 2. Create an R2 API token
**R2 → API → Manage API tokens → Create API token.** Give it **Object Read &
Write** and scope it to your bucket.

> Use an **R2 API token**, not an **Account API token** — this is the most common
> mistake.

## 3. Copy the keys
Copy the **Access Key ID** and the **Secret Access Key**. The secret is shown only
once.

## 4. Connect
Paste the **Account ID**, **bucket**, **prefix**, and keys into
**Settings → Cloudflare R2 Sync**, then press **Test connection**. When it says
`Connected to <bucket>`, sync once — you will see a preview of what will happen
before anything is written.
