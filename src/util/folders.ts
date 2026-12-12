import type { DataAdapter } from "obsidian";

/**
 * Create a folder and any missing parents. Obsidian's `DataAdapter.write` and
 * `writeBinary` do not create the parent folder, so a download into a vault
 * that does not have the folder yet fails with ENOENT.
 */
export async function ensureFolder(adapter: DataAdapter, folder: string): Promise<void> {
  const normalized = folder.replace(/^\/+|\/+$/g, "");
  if (!normalized) return;

  let current = "";
  for (const segment of normalized.split("/")) {
    if (!segment) continue;
    current = current ? `${current}/${segment}` : segment;
    if (await adapter.exists(current)) continue;
    try {
      await adapter.mkdir(current);
    } catch (err) {
      // A concurrent writer may have won the race; only rethrow if it is
      // still missing, so a real failure (permissions, invalid name) surfaces.
      if (!(await adapter.exists(current))) throw err;
    }
  }
}

/** Create the parent folder of a vault path, if it has one. */
export async function ensureParentFolder(adapter: DataAdapter, path: string): Promise<void> {
  const slash = path.lastIndexOf("/");
  if (slash < 0) return;
  const folder = path.slice(0, slash);
  if (!folder) return;
  await ensureFolder(adapter, folder);
}
