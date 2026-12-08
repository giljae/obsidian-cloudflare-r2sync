import type { DataAdapter } from "obsidian";
import { JOURNAL_VERSION } from "../constants";
import { sha256Hex } from "../crypto/hash";
import type { Journal, R2Config } from "../types";

export function emptyJournal(destination: string): Journal {
  return { version: JOURNAL_VERSION, destination, files: {}, conflicts: {} };
}

/** Identity of the bucket+prefix a journal belongs to. */
export async function destinationFingerprint(config: R2Config): Promise<string> {
  const endpoint = config.endpoint || `https://${config.accountId}.r2.cloudflarestorage.com`;
  return sha256Hex(`${endpoint}|${config.bucket}|${config.prefix}`);
}

/** Reads and writes the local base journal. Local-only; never uploaded. */
export class JournalStore {
  constructor(
    private readonly adapter: DataAdapter,
    private readonly journalPath: string
  ) {}

  async load(): Promise<Journal | null> {
    try {
      if (!(await this.adapter.exists(this.journalPath))) return null;
      const parsed = JSON.parse(await this.adapter.read(this.journalPath)) as Journal;
      if (!parsed || typeof parsed !== "object") return null;
      return {
        version: parsed.version ?? JOURNAL_VERSION,
        destination: parsed.destination ?? "",
        files: parsed.files ?? {},
        conflicts: parsed.conflicts ?? {},
      };
    } catch {
      return null;
    }
  }

  async save(journal: Journal): Promise<void> {
    const dir = this.journalPath.replace(/\/[^/]*$/, "");
    if (dir && !(await this.adapter.exists(dir))) {
      try {
        await this.adapter.mkdir(dir);
      } catch {
        /* the directory already exists */
      }
    }
    await this.adapter.write(this.journalPath, JSON.stringify(journal));
  }
}
