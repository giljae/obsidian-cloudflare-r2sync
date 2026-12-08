/**
 * All user-facing strings live here (English-only for 0.2.0) so the plugin can
 * be localized later without hunting through the UI code.
 */

export function formatMessage(
  template: string,
  params: Record<string, string | number>
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match
  );
}

export const MESSAGES = {
  pluginName: "Cloudflare R2 Vault Sync",
  notConnected: "Cloudflare R2 Vault Sync: not connected. Open settings to set it up.",
  connectedTo: "Connected to {bucket}.",
  testFailed: "Cloudflare R2 Vault Sync: {reason}",
  disconnected: "Disconnected from Cloudflare R2.",
  skipping: "Cloudflare R2 Vault Sync: skipped {count} path(s).",
  setupGuideTitle: "Set up Cloudflare R2 Vault Sync",
  previewTitle: "First sync",
  previewConfirm: "Sync now",
  previewCancel: "Cancel",
  statusTitle: "Cloudflare R2 Vault Sync — status",
  statusNoErrors: "No errors recorded.",
  retry: "Retry",
} as const;
