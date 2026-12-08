export const PLUGIN_ID = "cloudflare-vault-sync";
export const PLUGIN_NAME = "Cloudflare R2 Vault Sync";

/** Reserved remote key prefix; never treated as a vault file. */
export const RESERVED_DIR = ".r2sync";
export const TOMB_DIR = ".r2sync/tomb";
export const JOURNAL_FILENAME = "journal.json";
export const JOURNAL_VERSION = 1;

/** Custom-metadata keys written on every uploaded object (lowercase). */
export const META_SCHEMA = "2";
export const META_KEYS = {
  schema: "r2sync-v",
  fingerprint: "r2sync-fp",
  mtime: "r2sync-mtime",
  device: "r2sync-device",
} as const;

export const DEFAULT_MAX_UPLOAD_BYTES = 256 * 1024 * 1024;
export const RANGE_THRESHOLD = 64 * 1024 * 1024;
export const RANGE_SIZE = 16 * 1024 * 1024;
export const MAX_PUSH_ATTEMPTS = 3;
export const DEFAULT_REGION = "auto";
export const DEFAULT_SERVICE = "s3";
export const TOMBSTONE_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
export const SYNC_DEBOUNCE_MS = 3000;

/** The S3 endpoint for a Cloudflare account's R2 storage. */
export function r2Endpoint(accountId: string): string {
  return `https://${accountId}.r2.cloudflarestorage.com`;
}
