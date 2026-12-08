import { App, Modal } from "obsidian";

export interface SetupStep {
  title: string;
  body: string;
}

/** The four steps the setup guide walks a new user through. */
export const SETUP_STEPS: SetupStep[] = [
  {
    title: "1. Create a bucket",
    body: "In the Cloudflare dashboard, open the R2 object storage page and create a bucket. The free tier is plenty for notes and attachments.",
  },
  {
    title: "2. Create an R2 API token",
    body: "R2 → Overview → Account Details → Manage API Tokens → Create Account API token (or Create User API token). Under Permissions choose Object Read & Write and scope it to your bucket. Use an R2 API token — not a general Cloudflare API token.",
  },
  {
    title: "3. Copy the keys",
    body: "Copy the Access Key ID and the Secret Access Key from the token you just created. The Secret Access Key is shown only once.",
  },
  {
    title: "4. Connect",
    body: "Paste the Account ID (R2 overview → Account Details), the bucket name and a prefix. Paste the Access Key ID directly. For the Secret Access Key, click the field, create a secret (any name) and paste the key as its value. Set Region to auto, then press Test connection.",
  },
];

const R2_DASHBOARD = "https://dash.cloudflare.com/?to=/:account/r2";

export class SetupGuideModal extends Modal {
  constructor(app: App) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "Set up Cloudflare R2 Sync" });

    for (const step of SETUP_STEPS) {
      const div = contentEl.createDiv({ cls: "cloudflare-r2-sync-setup-step" });
      div.createEl("h4", { text: step.title });
      div.createEl("p", { text: step.body });
    }

    const buttons = contentEl.createDiv({ cls: "cloudflare-r2-sync-conflict-buttons" });
    const open = buttons.createEl("button", { text: "Open Cloudflare R2" });
    open.addEventListener("click", () => window.open(R2_DASHBOARD, "_blank"));
  }
}
