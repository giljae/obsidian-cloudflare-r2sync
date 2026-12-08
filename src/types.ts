export type ConflictStrategy =
  | "ask"
  | "newer-wins"
  | "local-wins"
  | "remote-wins"
  | "keep-both";

/** Everything needed to build and sign an S3 request. */
export interface R2Config {
  accountId: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  /** Advanced override; "" derives the endpoint from the account id. */
  endpoint: string;
  pathStyle: boolean;
}

export interface PluginSettings extends R2Config {
  deviceId: string;
  autoSync: boolean;
  syncOnStartup: boolean;
  syncIntervalMs: number;
  syncIntervalMinutes: number;
  syncOnFocus: boolean;
  excludePatterns: string[];
  includeConfigDir: boolean;
  conflictStrategy: ConflictStrategy;
  maxUploadBytes: number;
  lastSyncTime: number;
  lastError: string;
  lastErrorAt: number;
  setupGuideSeen: boolean;
  verified: boolean;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  accountId: "",
  bucket: "",
  prefix: "",
  accessKeyId: "",
  secretAccessKey: "",
  region: "auto",
  endpoint: "",
  pathStyle: false,
  deviceId: "",
  autoSync: true,
  syncOnStartup: true,
  syncIntervalMs: 3000,
  syncIntervalMinutes: 5,
  syncOnFocus: true,
  excludePatterns: [],
  includeConfigDir: false,
  conflictStrategy: "ask",
  maxUploadBytes: 256 * 1024 * 1024,
  lastSyncTime: 0,
  lastError: "",
  lastErrorAt: 0,
  setupGuideSeen: false,
  verified: false,
};

export type SyncStatus =
  | "idle"
  | "pulling"
  | "pushing"
  | "conflict"
  | "error"
  | "connecting";

export interface LocalFile {
  path: string;
  size: number;
  mtime: number;
}

export interface RemoteObject {
  key: string;
  etag: string;
  size: number;
  lastModified: number;
}

/** Decoded `x-amz-meta-r2sync-*` values from an object HEAD. */
export interface RemoteMeta {
  schema?: number;
  fingerprint?: string;
  mtime?: number;
  device?: string;
}

export type LocalState = "L0" | "L+" | "L=" | "LΔ";
export type RemoteState = "R0" | "R+" | "R=" | "RΔ";

export type SyncAction =
  | "skip"
  | "upload"
  | "download"
  | "delete-local"
  | "delete-remote"
  | "adopt"
  | "forget"
  | "conflict";

export type ConflictMode = "both" | "local-only" | "remote-only";

export interface PlanInput {
  path: string;
  local: LocalState;
  remote: RemoteState;
  hasBaseline: boolean;
  localFingerprint?: string;
  remoteFingerprint?: string;
}

export interface SyncPlanItem {
  path: string;
  action: SyncAction;
  reason: string;
  conflictMode?: ConflictMode;
}

/** The last-synced state of one path. */
export interface JournalEntry {
  fp: string;
  etag: string;
  size: number;
  mtime: number;
  device: string;
  syncedAt: number;
}

export interface ConflictRecord {
  path: string;
  mode: ConflictMode;
  localFp?: string;
  remoteFp?: string;
  remoteEtag?: string;
  remoteKey: string;
  detectedAt: number;
}

export interface Journal {
  version: number;
  destination: string;
  files: Record<string, JournalEntry>;
  conflicts: Record<string, ConflictRecord>;
}

/** A conflict surfaced to the UI. `ours`/`theirs` are text when readable. */
export interface ConflictFile {
  path: string;
  mode: ConflictMode;
  ours: string;
  theirs: string;
  oursSize?: number;
  theirsSize?: number;
  oursMtime?: number;
  theirsMtime?: number;
  binary?: boolean;
}

/** A path the sync skipped, with a human reason. */
export interface SkipInfo {
  path: string;
  reason: string;
}

export interface FileCounts {
  count: number;
  bytes: number;
}

/** A write-free description of what a sync would do. */
export interface PreviewResult {
  uploads: FileCounts;
  downloads: FileCounts;
  remoteDeletes: string[];
  localDeletes: string[];
  conflicts: ConflictFile[];
  skipped: SkipInfo[];
  error?: string;
}

export interface SyncResult {
  success: boolean;
  conflicts: ConflictFile[];
  skipped: SkipInfo[];
  error?: string;
}
