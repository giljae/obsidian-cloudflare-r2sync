import type { DataAdapter } from "obsidian";
import {
  MAX_PUSH_ATTEMPTS,
  META_KEYS,
  META_SCHEMA,
  RANGE_SIZE,
  RANGE_THRESHOLD,
  TOMBSTONE_MAX_AGE_MS,
} from "../constants";
import { sha256Hex } from "../crypto/hash";
import type { R2Client } from "../r2/client";
import { isPreconditionFailed } from "../r2/errors";
import { joinPrefix, stripPrefix } from "../r2/endpoint";
import { isExcluded } from "../util/exclude";
import { ensureParentFolder } from "../util/folders";
import { findUnsafePaths, type UnsafePath } from "../util/path-safety";
import { fingerprintFile } from "./fingerprint";
import { destinationFingerprint, emptyJournal, type JournalStore } from "./journal";
import { planPath } from "./planner";
import { readTombstones, pruneTombstones, writeTombstone, type Tombstone } from "./tombstones";
import type {
  ConflictFile,
  ConflictMode,
  ConflictRecord,
  Journal,
  LocalState,
  R2Config,
  RemoteObject,
  RemoteState,
  PreviewResult,
  SkipInfo,
  SyncAction,
  SyncPlanItem,
  SyncResult,
} from "../types";

export interface EngineDeps {
  adapter: DataAdapter;
  client: R2Client;
  journal: JournalStore;
  config: R2Config;
  deviceId: string;
  excludePatterns: string[];
  maxUploadBytes: number;
  now?: () => number;
  onSkip?: (skips: SkipInfo[]) => void;
  onProgress?: (done: number, total: number) => void;
}

export type ConflictResolution =
  | { kind: "local" }
  | { kind: "remote" }
  | { kind: "keep-both" };

interface Classification {
  plans: SyncPlanItem[];
  localInfo: Map<string, { state: LocalState; fp?: string }>;
  remoteInfo: Map<string, { state: RemoteState; fp?: string; etag?: string; size?: number }>;
  remoteMap: Map<string, RemoteObject>;
  tombstones: Map<string, Tombstone>;
  unsafeSkips: SkipInfo[];
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}

interface ConflictSide {
  text: string;
  size?: number;
  mtime?: number;
  binary: boolean;
}

const EMPTY_SIDE: ConflictSide = { text: "", binary: false };

function unsafeReason(unsafe: UnsafePath): string {
  if (unsafe.kind === "non-nfc") return "filename is not NFC-normalised";
  if (unsafe.kind === "windows-invalid") return unsafe.detail;
  return `collides with another file on this platform (${unsafe.detail})`;
}

function oversizeReason(maxBytes: number): string {
  return `larger than the ${Math.round(maxBytes / (1024 * 1024))} MiB upload limit`;
}

function conflictCopyName(path: string, device: string, date: string): string {
  const slash = path.lastIndexOf("/");
  const dir = slash >= 0 ? path.slice(0, slash + 1) : "";
  const name = path.slice(slash + 1);
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  return `${dir}${stem} (conflict from ${device} ${date})${ext}`;
}

/** Three-way reconcile of a vault against one R2 bucket prefix. */
export class SyncEngine {
  private journal!: Journal;
  private readonly now: () => number;

  constructor(private readonly deps: EngineDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  async sync(_changed: string[]): Promise<SyncResult> {
    try {
      return await this.run();
    } catch (err) {
      return {
        success: false,
        conflicts: [],
        skipped: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async pull(): Promise<SyncResult> {
    return this.sync([]);
  }

  // ── Run ──────────────────────────────────────────────────────────────────

  private async prepareJournal(): Promise<Journal> {
    const destination = await destinationFingerprint(this.deps.config);
    const loaded = await this.deps.journal.load();
    this.journal = !loaded || loaded.destination !== destination ? emptyJournal(destination) : loaded;
    return this.journal;
  }

  /** Scan, classify, and plan. Reads only; never writes to the vault or bucket. */
  private async classify(): Promise<Classification> {
    const { client, config, excludePatterns } = this.deps;

    const allLocal = await this.listLocal();
    const localPaths = allLocal.filter((path) => !isExcluded(path, excludePatterns));

    const listing = await client.listAll(joinPrefix(config.prefix, ""));
    const remoteMap = new Map<string, RemoteObject>();
    for (const obj of listing) {
      const rel = stripPrefix(config.prefix, obj.key);
      if (rel === null || rel.startsWith(".r2sync/")) continue;
      if (isExcluded(rel, excludePatterns)) continue;
      remoteMap.set(rel, obj);
    }

    // Paths that cannot round-trip across platforms are skipped on BOTH sides: a
    // remote key would otherwise be written to a name this OS cannot hold.
    const unsafe = findUnsafePaths([...new Set([...localPaths, ...remoteMap.keys()])]);
    const unsafeSet = new Set(unsafe.map((u) => u.path));
    const unsafeSkips: SkipInfo[] = unsafe.map((u) => ({ path: u.path, reason: unsafeReason(u) }));
    for (const path of unsafeSet) remoteMap.delete(path);
    const localSet = new Set(localPaths.filter((path) => !unsafeSet.has(path)));

    const tombstones = await readTombstones(client, config.prefix);

    const localInfo = new Map<string, { state: LocalState; fp?: string }>();
    const remoteInfo = new Map<string, { state: RemoteState; fp?: string; etag?: string; size?: number }>();
    const paths = new Set<string>([
      ...localSet,
      ...remoteMap.keys(),
      ...Object.keys(this.journal.files),
    ]);

    const plans: SyncPlanItem[] = [];
    for (const path of paths) {
      const local = await this.classifyLocal(path, localSet);
      const remote = await this.classifyRemote(path, remoteMap, localSet);
      localInfo.set(path, local);
      remoteInfo.set(path, remote);

      const hasBaseline = Boolean(this.journal.files[path]);
      let item = planPath({
        path,
        local: local.state,
        remote: remote.state,
        hasBaseline,
        localFingerprint: local.fp,
        remoteFingerprint: remote.fp,
      });

      // A fresh device must not resurrect a file the remote deleted.
      if (
        item.action === "upload" &&
        !hasBaseline &&
        localSet.has(path) &&
        remote.state === "R0" &&
        tombstones.has(path)
      ) {
        item = { path, action: "conflict", reason: "Remote deletion recorded", conflictMode: "local-only" };
      }
      plans.push(item);
    }

    return { plans, localInfo, remoteInfo, remoteMap, tombstones, unsafeSkips };
  }

  private async run(): Promise<SyncResult> {
    const { adapter, client, config, deviceId } = this.deps;
    const skipped: SkipInfo[] = [];
    const note = (skips: SkipInfo[]) => {
      if (skips.length === 0) return;
      skipped.push(...skips);
      this.deps.onSkip?.(skips);
    };

    await this.prepareJournal();
    if (Object.keys(this.journal.conflicts).length > 0) {
      return { success: false, conflicts: await this.describeConflicts(), skipped };
    }

    const c = await this.classify();
    const { plans, localInfo, remoteInfo, remoteMap, tombstones } = c;
    note(c.unsafeSkips);

    if (tombstones.size > 0) {
      try {
        await pruneTombstones(client, config.prefix, this.now(), TOMBSTONE_MAX_AGE_MS);
      } catch {
        /* pruning is best-effort */
      }
    }

    const byAction = (action: SyncAction) => plans.filter((p) => p.action === action);

    const total =
      byAction("upload").length +
      byAction("download").length +
      byAction("delete-local").length +
      byAction("delete-remote").length;
    let done = 0;
    const tick = () => {
      done += 1;
      this.deps.onProgress?.(done, total);
    };
    this.deps.onProgress?.(0, total);

    // Adopt unchanged-but-identical content without transferring.
    for (const item of byAction("adopt")) {
      const ri = remoteInfo.get(item.path)!;
      this.recordBase(item.path, {
        fp: ri.fp ?? this.journal.files[item.path]?.fp ?? "",
        etag: ri.etag ?? "",
        size: ri.size ?? 0,
        mtime: (await adapter.stat(item.path))?.mtime ?? 0,
      });
    }
    for (const item of byAction("forget")) delete this.journal.files[item.path];

    // Downloads.
    for (const item of byAction("download")) {
      const obj = remoteMap.get(item.path)!;
      const dl = await this.downloadObject(item.path, obj.key, obj.size);
      this.recordBase(item.path, {
        fp: dl.fp,
        etag: dl.etag,
        size: dl.size,
        mtime: (await adapter.stat(item.path))?.mtime ?? 0,
      });
      tick();
    }

    // Uploads.
    const conflicts: ConflictFile[] = [];
    for (const item of byAction("upload")) {
      const outcome = await this.upload(item.path);
      if (outcome === "skipped") {
        note([{ path: item.path, reason: oversizeReason(this.deps.maxUploadBytes) }]);
      } else if (outcome === "conflict") {
        const record: ConflictRecord = {
          path: item.path,
          mode: "both",
          localFp: localInfo.get(item.path)?.fp,
          remoteEtag: remoteMap.get(item.path)?.etag,
          remoteKey: joinPrefix(config.prefix, item.path),
          detectedAt: this.now(),
        };
        this.journal.conflicts[item.path] = record;
        conflicts.push(await this.buildConflict(item.path, "both"));
      }
      tick();
    }

    // Local and remote deletions.
    for (const item of byAction("delete-local")) {
      await adapter.remove(item.path).catch(() => undefined);
      delete this.journal.files[item.path];
      tick();
    }
    for (const item of byAction("delete-remote")) {
      await client.delete(joinPrefix(config.prefix, item.path)).catch(() => undefined);
      await writeTombstone(client, config.prefix, {
        path: item.path,
        deletedAt: this.now(),
        device: deviceId,
      });
      delete this.journal.files[item.path];
      tick();
    }

    // Conflicts.
    for (const item of byAction("conflict")) {
      const mode = item.conflictMode ?? "both";
      const record: ConflictRecord = {
        path: item.path,
        mode,
        localFp: localInfo.get(item.path)?.fp,
        remoteFp: remoteInfo.get(item.path)?.fp,
        remoteEtag: remoteInfo.get(item.path)?.etag,
        remoteKey: joinPrefix(config.prefix, item.path),
        detectedAt: this.now(),
      };
      this.journal.conflicts[item.path] = record;
      conflicts.push(await this.buildConflict(item.path, mode));
    }

    await this.deps.journal.save(this.journal);
    return { success: conflicts.length === 0, conflicts, skipped };
  }

  /** A write-free description of what a sync would do. */
  async preview(): Promise<PreviewResult> {
    const base: PreviewResult = {
      uploads: { count: 0, bytes: 0 },
      downloads: { count: 0, bytes: 0 },
      remoteDeletes: [],
      localDeletes: [],
      conflicts: [],
      skipped: [],
    };
    try {
      await this.prepareJournal();
      if (Object.keys(this.journal.conflicts).length > 0) {
        return { ...base, conflicts: await this.describeConflicts() };
      }

      const c = await this.classify();
      const pick = (action: SyncAction) => c.plans.filter((p) => p.action === action);

      let uploadBytes = 0;
      for (const item of pick("upload")) {
        uploadBytes += (await this.deps.adapter.stat(item.path))?.size ?? 0;
      }
      let downloadBytes = 0;
      for (const item of pick("download")) {
        downloadBytes += c.remoteMap.get(item.path)?.size ?? 0;
      }

      const conflicts: ConflictFile[] = [];
      for (const item of pick("conflict")) {
        conflicts.push(
          await this.buildConflict(item.path, item.conflictMode ?? "both")
        );
      }

      return {
        uploads: { count: pick("upload").length, bytes: uploadBytes },
        downloads: { count: pick("download").length, bytes: downloadBytes },
        remoteDeletes: pick("delete-remote").map((p) => p.path),
        localDeletes: pick("delete-local").map((p) => p.path),
        conflicts,
        skipped: c.unsafeSkips,
      };
    } catch (err) {
      return { ...base, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private async buildConflict(path: string, mode: ConflictMode): Promise<ConflictFile> {
    const remoteKey = joinPrefix(this.deps.config.prefix, path);
    const ours = mode === "remote-only" ? EMPTY_SIDE : await this.readSide(path);
    const theirs = mode === "local-only" ? EMPTY_SIDE : await this.readRemoteSide(remoteKey);
    return {
      path,
      mode,
      ours: ours.text,
      theirs: theirs.text,
      oursSize: ours.size,
      theirsSize: theirs.size,
      oursMtime: ours.mtime,
      theirsMtime: theirs.mtime,
      binary: ours.binary || theirs.binary,
    };
  }

  private async readSide(path: string): Promise<ConflictSide> {
    try {
      const bytes = new Uint8Array(await this.deps.adapter.readBinary(path));
      const stat = await this.deps.adapter.stat(path);
      const binary = bytes.includes(0);
      return {
        text: binary ? "" : new TextDecoder().decode(bytes),
        size: stat?.size ?? bytes.byteLength,
        mtime: stat?.mtime,
        binary,
      };
    } catch {
      return EMPTY_SIDE;
    }
  }

  private async readRemoteSide(key: string): Promise<ConflictSide> {
    try {
      const { bytes } = await this.deps.client.getBytes(key);
      const binary = bytes.includes(0);
      return {
        text: binary ? "" : new TextDecoder().decode(bytes),
        size: bytes.byteLength,
        binary,
      };
    } catch {
      return EMPTY_SIDE;
    }
  }

  // ── Classification ───────────────────────────────────────────────────────

  private async classifyLocal(
    path: string,
    localSet: Set<string>
  ): Promise<{ state: LocalState; fp?: string }> {
    if (!localSet.has(path)) return { state: "L0" };
    const base = this.journal.files[path];
    if (!base) {
      const f = await this.safeFingerprint(path);
      return { state: "L+", fp: f?.fp };
    }
    const stat = await this.deps.adapter.stat(path);
    if (stat && stat.size === base.size && stat.mtime === base.mtime) {
      return { state: "L=", fp: base.fp };
    }
    const f = await this.safeFingerprint(path);
    if (!f) return { state: "LΔ" };
    return { state: f.fp === base.fp ? "L=" : "LΔ", fp: f.fp };
  }

  private async classifyRemote(
    path: string,
    remoteMap: Map<string, RemoteObject>,
    localSet: Set<string>
  ): Promise<{ state: RemoteState; fp?: string; etag?: string; size?: number }> {
    const obj = remoteMap.get(path);
    if (!obj) return { state: "R0" };
    const base = this.journal.files[path];
    if (!base) {
      // Without a base the only way to tell identical content apart is the
      // fingerprint the uploader stored on the object. Only a path that also
      // exists locally needs the comparison (a remote-only file is downloaded).
      const fp = localSet.has(path)
        ? (await this.deps.client.head(obj.key).catch(() => null))?.meta.fingerprint
        : undefined;
      return { state: "R+", fp, etag: obj.etag, size: obj.size };
    }
    if (obj.etag === base.etag && obj.size === base.size) {
      return { state: "R=", fp: base.fp, etag: obj.etag, size: obj.size };
    }
    const head = await this.deps.client.head(obj.key).catch(() => null);
    if (head && head.meta.fingerprint === base.fp) {
      return { state: "R=", fp: base.fp, etag: head.etag, size: head.size };
    }
    return { state: "RΔ", fp: head?.meta.fingerprint, etag: obj.etag, size: obj.size };
  }

  // ── Transfers ────────────────────────────────────────────────────────────

  private async upload(path: string): Promise<"done" | "conflict" | "skipped"> {
    const { adapter, client, config, deviceId, maxUploadBytes } = this.deps;
    const stat = await adapter.stat(path);
    if (!stat || stat.size > maxUploadBytes) return "skipped";

    const fingerprint = await fingerprintFile(adapter, path);
    const bytes = new Uint8Array(await adapter.readBinary(path));
    const key = joinPrefix(config.prefix, path);
    const meta: Record<string, string> = {
      [META_KEYS.schema]: META_SCHEMA,
      [META_KEYS.fingerprint]: fingerprint.fp,
      [META_KEYS.mtime]: String(fingerprint.mtime),
      [META_KEYS.device]: deviceId,
    };

    for (let attempt = 0; ; attempt += 1) {
      const base = this.journal.files[path];
      try {
        const { etag } = await client.put(key, bytes, {
          meta,
          ...(base ? { ifMatch: base.etag } : { ifNoneMatch: "*" }),
        });
        this.recordBase(path, { fp: fingerprint.fp, etag, size: fingerprint.size, mtime: fingerprint.mtime });
        return "done";
      } catch (err) {
        if (!isPreconditionFailed(err) || attempt >= MAX_PUSH_ATTEMPTS) throw err;
        const head = await client.head(key).catch(() => null);
        if (head && head.meta.fingerprint === fingerprint.fp) {
          this.recordBase(path, { fp: fingerprint.fp, etag: head.etag, size: fingerprint.size, mtime: fingerprint.mtime });
          return "done";
        }
        if (!head) continue; // the object vanished; retry
        return "conflict"; // another device wrote different content
      }
    }
  }

  private async downloadObject(
    path: string,
    key: string,
    size: number
  ): Promise<{ fp: string; size: number; etag: string }> {
    const { adapter, client } = this.deps;
    // A fresh vault has no folders yet, and the adapter will not create them.
    await ensureParentFolder(adapter, path);
    if (size >= RANGE_THRESHOLD) {
      let first = true;
      for (let start = 0; start < size; start += RANGE_SIZE) {
        const end = Math.min(start + RANGE_SIZE, size) - 1;
        const { bytes } = await client.getBytes(key, { start, end });
        if (first) {
          await adapter.writeBinary(path, toArrayBuffer(bytes));
          first = false;
        } else {
          await adapter.appendBinary(path, toArrayBuffer(bytes));
        }
      }
      const fingerprint = await fingerprintFile(adapter, path);
      const head = await client.head(key).catch(() => null);
      return { fp: fingerprint.fp, size: fingerprint.size, etag: head?.etag ?? "" };
    }
    const { bytes, etag } = await client.getBytes(key);
    await adapter.writeBinary(path, toArrayBuffer(bytes));
    return { fp: await sha256Hex(bytes), size: bytes.byteLength, etag };
  }

  // ── Conflict resolution ──────────────────────────────────────────────────

  async resolveConflict(path: string, resolution: ConflictResolution): Promise<number> {
    const journal = await this.deps.journal.load();
    if (!journal || !journal.conflicts[path]) return journal ? Object.keys(journal.conflicts).length : 0;
    this.journal = journal;

    const { adapter, client, config, deviceId } = this.deps;
    const key = joinPrefix(config.prefix, path);
    const localExists = await adapter.exists(path);
    const head = await client.head(key).catch(() => null);

    const keepBoth = resolution.kind === "keep-both" && Boolean(head) && localExists;
    const chooseRemote =
      resolution.kind === "remote" || (resolution.kind === "keep-both" && Boolean(head));

    if (keepBoth) {
      const date = new Date(this.now()).toISOString().slice(0, 10);
      const copy = conflictCopyName(path, deviceId, date);
      await adapter.rename(path, copy);
      const dl = await this.downloadObject(path, key, head!.size);
      this.recordBase(path, {
        fp: dl.fp,
        etag: head!.etag,
        size: dl.size,
        mtime: (await adapter.stat(path))?.mtime ?? 0,
      });
    } else if (chooseRemote) {
      if (head) {
        const dl = await this.downloadObject(path, key, head.size);
        this.recordBase(path, {
          fp: dl.fp,
          etag: head.etag,
          size: dl.size,
          mtime: (await adapter.stat(path))?.mtime ?? 0,
        });
      } else {
        if (localExists) await adapter.remove(path).catch(() => undefined);
        delete journal.files[path];
      }
    } else if (localExists) {
      await this.upload(path);
    } else {
      await client.delete(key).catch(() => undefined);
      await writeTombstone(client, config.prefix, { path, deletedAt: this.now(), device: deviceId });
      delete journal.files[path];
    }

    delete journal.conflicts[path];
    await this.deps.journal.save(journal);
    return Object.keys(journal.conflicts).length;
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private recordBase(path: string, info: { fp: string; etag: string; size: number; mtime: number }): void {
    this.journal.files[path] = { ...info, device: this.deps.deviceId, syncedAt: this.now() };
  }

  private async describeConflicts(): Promise<ConflictFile[]> {
    const out: ConflictFile[] = [];
    for (const record of Object.values(this.journal.conflicts)) {
      out.push(await this.buildConflict(record.path, record.mode));
    }
    return out;
  }

  private async safeFingerprint(path: string) {
    try {
      return await fingerprintFile(this.deps.adapter, path);
    } catch {
      return null;
    }
  }

  private async listLocal(): Promise<string[]> {
    const out: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      const listing = await this.deps.adapter.list(dir).catch(() => null);
      if (!listing) return;
      for (const file of listing.files) out.push(file);
      for (const folder of listing.folders) await walk(folder);
    };
    await walk("");
    return out;
  }
}
