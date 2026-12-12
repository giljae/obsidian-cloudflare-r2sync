import { describe, it, expect } from "vitest";
import { ensureFolder, ensureParentFolder } from "../../src/util/folders";
import { MemoryAdapter } from "../helpers/memory-adapter";

/** A MemoryAdapter that refuses to write into a folder that does not exist,
 * the way Obsidian's FileSystemAdapter does (ENOENT). */
class StrictAdapter extends MemoryAdapter {
  async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    await this.requireParent(path);
    return super.writeBinary(path, data);
  }
  async appendBinary(path: string, data: ArrayBuffer): Promise<void> {
    await this.requireParent(path);
    return super.appendBinary(path, data);
  }
  private async requireParent(path: string): Promise<void> {
    const slash = path.lastIndexOf("/");
    const dir = slash >= 0 ? path.slice(0, slash) : "";
    if (dir && !(await this.exists(dir))) {
      throw new Error(`ENOENT: no such file or directory, open '${path}'`);
    }
  }
}

describe("ensureFolder", () => {
  it("creates every missing parent, and is a no-op afterwards", async () => {
    const a = new MemoryAdapter();
    await ensureFolder(a, "Attatchments/deep/nested");
    expect(await a.exists("Attatchments")).toBe(true);
    expect(await a.exists("Attatchments/deep")).toBe(true);
    expect(await a.exists("Attatchments/deep/nested")).toBe(true);
    await ensureFolder(a, "Attatchments/deep/nested");
  });

  it("ignores empty paths and trims surrounding slashes", async () => {
    const a = new MemoryAdapter();
    await ensureFolder(a, "");
    await ensureFolder(a, "/notes/");
    expect(await a.exists("notes")).toBe(true);
  });
});

describe("ensureParentFolder", () => {
  it("creates the parent of a vault path", async () => {
    const a = new StrictAdapter();
    await ensureParentFolder(a, "Attatchments/report.pdf");
    await expect(a.writeBinary("Attatchments/report.pdf", new ArrayBuffer(0))).resolves.toBeUndefined();
  });

  it("does nothing for a root-level path", async () => {
    const a = new StrictAdapter();
    await ensureParentFolder(a, "note.md");
    expect(await a.writeBinary("note.md", new ArrayBuffer(0))).toBeUndefined();
  });
});
