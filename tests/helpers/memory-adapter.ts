import type { DataAdapter, DataWriteOptions, ListedFiles, Stat } from "obsidian";

function toArrayBuffer(data: string | ArrayBuffer | Uint8Array): ArrayBuffer {
  if (typeof data === "string") {
    const enc = new TextEncoder().encode(data);
    return enc.buffer.slice(enc.byteOffset, enc.byteOffset + enc.byteLength) as ArrayBuffer;
  }
  if (data instanceof Uint8Array) {
    const out = new ArrayBuffer(data.byteLength);
    new Uint8Array(out).set(data);
    return out;
  }
  return data.slice(0);
}

/** An in-memory `DataAdapter` for tests. */
export class MemoryAdapter implements DataAdapter {
  private files = new Map<string, ArrayBuffer>();
  private dirs = new Set<string>();
  private mtimes = new Map<string, number>();
  private clock = 1000;

  getName(): string {
    return "memory";
  }
  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.dirs.has(path);
  }
  async stat(path: string): Promise<Stat | null> {
    if (this.dirs.has(path)) return { type: "folder", ctime: 0, mtime: 0, size: 0 };
    const file = this.files.get(path);
    if (!file) return null;
    return { type: "file", ctime: 0, mtime: this.mtimes.get(path) ?? 0, size: file.byteLength };
  }
  async list(path: string): Promise<ListedFiles> {
    const prefix = path ? `${path.replace(/\/+$/, "")}/` : "";
    const files: string[] = [];
    const folders: string[] = [];
    for (const p of this.files.keys()) {
      if (p.startsWith(prefix) && !p.slice(prefix.length).includes("/")) files.push(p);
    }
    for (const d of this.dirs) {
      if (d !== path && d.startsWith(prefix) && !d.slice(prefix.length).includes("/")) folders.push(d);
    }
    return { files, folders };
  }
  async read(path: string): Promise<string> {
    return new TextDecoder().decode(await this.readBinary(path));
  }
  async readBinary(path: string): Promise<ArrayBuffer> {
    const file = this.files.get(path);
    if (!file) throw new Error(`ENOENT: ${path}`);
    return file.slice(0);
  }
  async write(path: string, data: string, _o?: DataWriteOptions): Promise<void> {
    this.put(path, toArrayBuffer(data));
  }
  async writeBinary(path: string, data: ArrayBuffer, _o?: DataWriteOptions): Promise<void> {
    this.put(path, data.slice(0));
  }
  async append(path: string, data: string, _o?: DataWriteOptions): Promise<void> {
    await this.appendBinary(path, toArrayBuffer(data));
  }
  async appendBinary(path: string, data: ArrayBuffer, _o?: DataWriteOptions): Promise<void> {
    const prev = this.files.get(path);
    const next = new ArrayBuffer((prev?.byteLength ?? 0) + data.byteLength);
    const view = new Uint8Array(next);
    if (prev) view.set(new Uint8Array(prev), 0);
    view.set(new Uint8Array(data), prev?.byteLength ?? 0);
    this.put(path, next);
  }
  async process(path: string, fn: (data: string) => string, o?: DataWriteOptions): Promise<string> {
    const out = fn(await this.read(path));
    await this.write(path, out, o);
    return out;
  }
  getResourcePath(path: string): string {
    return path;
  }
  async mkdir(path: string): Promise<void> {
    this.dirs.add(path);
  }
  async trashSystem(): Promise<boolean> {
    return true;
  }
  async trashLocal(path: string): Promise<void> {
    await this.remove(path);
  }
  async rmdir(path: string, recursive: boolean): Promise<void> {
    for (const p of [...this.files.keys()]) {
      if (p === path || (recursive && p.startsWith(`${path}/`))) this.files.delete(p);
    }
    for (const d of [...this.dirs]) {
      if (d === path || (recursive && d.startsWith(`${path}/`))) this.dirs.delete(d);
    }
  }
  async remove(path: string): Promise<void> {
    this.files.delete(path);
    this.dirs.delete(path);
  }
  async rename(from: string, to: string): Promise<void> {
    const file = this.files.get(from);
    if (file) {
      this.files.set(to, file);
      this.files.delete(from);
    }
  }
  async copy(from: string, to: string): Promise<void> {
    const file = this.files.get(from);
    if (file) this.files.set(to, file.slice(0));
  }

  private put(path: string, data: ArrayBuffer): void {
    this.files.set(path, data);
    this.mtimes.set(path, this.clock++);
    const parts = path.split("/");
    parts.pop();
    let acc = "";
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      this.dirs.add(acc);
    }
  }
}
