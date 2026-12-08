/**
 * Derive the default bucket prefix from a vault name: lowercase, runs of
 * non-alphanumerics collapse to a single dash, leading/trailing dashes
 * trimmed. Falls back to "vault" when nothing usable remains.
 */
export function vaultNameToPrefix(vaultName: string): string {
  const slug = vaultName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "vault";
}
