# Cloudflare R2 Vault Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an Obsidian plugin that keeps a vault in sync across devices through a private Cloudflare R2 bucket, with three-way, never-silently-overwrite reconciliation.

**Architecture:** A pure THREE-WAY reconciler compares each vault path against a local per-file base journal and the remote object listing, using SHA-256 content fingerprints (stored locally and on each object as S3 custom metadata). A hand-rolled SigV4 S3 client (list/head/get/get-range/put/delete) runs over Obsidian's `requestUrl`. Non-conflicting changes apply automatically; every edit/delete collision opens a file-level conflict modal. Long-lived state lives in a local `journal.json`; deletions leave small remote tombstones so a freshly-installed device never silently resurrects a file.

**Tech Stack:** TypeScript, Obsidian API (`Plugin`, `PluginSettingTab`, `DataAdapter`, `requestUrl`), esbuild, vitest, `hash-wasm` (pure-JS SHA-256/HMAC fallback).

**Spec:** `docs/superpowers/specs/2026-12-08-cloudflare-vault-sync-design.md`

## Global Constraints

- Obsidian **1.13.0+**; `manifest.json` `isDesktopOnly: false`.
- Plugin id **`cloudflare-vault-sync`**; display name **`Cloudflare R2 Vault Sync`**; repo `obsidian-cloudflare-r2sync`.
- All network I/O goes through Obsidian's `requestUrl` (`throw: false`). Never `fetch`/`XMLHttpRequest`.
- Filesystem access only through `DataAdapter`. No `require('fs')`, no Node globals at runtime.
- Credentials live only in `data.json`; the Secret Access Key is **never** uploaded. The plugin's own `data.json` and `journal.json` are always excluded from sync.
- Reserved remote prefix **`.r2sync/`** (tombstones under `.r2sync/tomb/`) is never treated as a vault file.
- Fingerprints are SHA-256 hex of plaintext bytes. `ETag` is a revision token only; never content identity.
- Byte-preserving: never decode a binary payload as text; never rewrite line endings.
- Defaults (verbatim): `syncIntervalMs = 3000`, `syncIntervalMinutes = 5`, `syncOnStartup = true`, `syncOnFocus = true`, `autoSync = true`, `includeConfigDir = false`, `conflictStrategy = "ask"`, `maxUploadBytes = 268435456` (256 MiB), range threshold `67108864` (64 MiB), range size `16777216` (16 MiB), `MAX_PUSH_ATTEMPTS = 3`, `TOMBSTONE_MAX_AGE_MS = 15552000000` (180 days), region `"auto"`, service `"s3"`.
- README is English. Commits are Conventional Commits.

## Review Focus

Covered by the named test in the owning task's steps:

1. A local path that differs from a remote key only by letter case — must be skipped with a warning, never uploaded or overwritten (Task 4, Task 16).
2. A binary file (e.g. PNG) — must round-trip byte-for-byte, never decoded as text (Task 6, Task 16).
3. A remote object with no `r2sync-fp` metadata (written by another tool) — must be treated as changed when the ETag moves, never silently adopted or deleted (Task 11, Task 16).
4. A `PUT` that loses a race and returns `412` — must re-plan and retry, never overwrite and never crash (Task 10, Task 16).
5. A zero-byte file (and a vault containing only OS junk) — must hash, sync, and delete correctly (Task 6, Task 3).

---

## Task 1: Project scaffold, constants, and shared types

**Files:**
- Create: `package.json`, `tsconfig.json`, `esbuild.config.mjs`, `vitest.config.ts`, `manifest.json`, `versions.json`, `styles.css`, `.gitignore`
- Create: `tests/mocks/obsidian.ts`, `tests/setup.ts`
- Create: `src/constants.ts`, `src/types.ts`
- Test: `tests/constants.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `PLUGIN_ID`, `PLUGIN_NAME`, `RESERVED_DIR`, `TOMB_DIR`, `JOURNAL_FILENAME`, `JOURNAL_VERSION`, `META_SCHEMA`, `META_KEYS`, `DEFAULT_MAX_UPLOAD_BYTES`, `RANGE_THRESHOLD`, `RANGE_SIZE`, `MAX_PUSH_ATTEMPTS`, `DEFAULT_REGION`, `DEFAULT_SERVICE`, `TOMBSTONE_MAX_AGE_MS`, `SYNC_DEBOUNCE_MS`, `r2Endpoint(accountId: string): string`; and the types `R2Config`, `PluginSettings`, `DEFAULT_SETTINGS`, `ConflictStrategy`, `SyncStatus`, `LocalFile`, `RemoteObject`, `RemoteMeta`, `LocalState`, `RemoteState`, `SyncAction`, `ConflictMode`, `PlanInput`, `SyncPlanItem`, `JournalEntry`, `ConflictRecord`, `Journal`, `ConflictFile`, `SyncResult`.

- [ ] **Step 1: Write the failing test**

`tests/constants.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { PLUGIN_ID, r2Endpoint, DEFAULT_MAX_UPLOAD_BYTES } from "../src/constants";
import { DEFAULT_SETTINGS } from "../src/types";

describe("constants", () => {
  it("has the confirmed id and endpoint", () => {
    expect(PLUGIN_ID).toBe("cloudflare-vault-sync");
    expect(r2Endpoint("abc123")).toBe("https://abc123.r2.cloudflarestorage.com");
  });
  it("ships the spec defaults", () => {
    expect(DEFAULT_SETTINGS.conflictStrategy).toBe("ask");
    expect(DEFAULT_SETTINGS.syncIntervalMs).toBe(3000);
    expect(DEFAULT_SETTINGS.syncIntervalMinutes).toBe(5);
    expect(DEFAULT_MAX_UPLOAD_BYTES).toBe(256 * 1024 * 1024);
    expect(DEFAULT_SETTINGS.region).toBe("auto");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/constants.test.ts`
Expected: FAIL — cannot resolve `../src/constants`.

- [ ] **Step 3: Write the config files**

`package.json`:

```json
{
  "name": "obsidian-cloudflare-r2sync",
  "version": "0.1.0",
  "description": "Sync your Obsidian vault across devices through a private Cloudflare R2 bucket.",
  "main": "main.js",
  "scripts": {
    "dev": "node esbuild.config.mjs",
    "build": "node esbuild.config.mjs production",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "license": "MIT",
  "dependencies": { "hash-wasm": "^4.11.0" },
  "devDependencies": {
    "@types/node": "^22.0.0",
    "esbuild": "^0.24.0",
    "obsidian": "latest",
    "tslib": "^2.7.0",
    "typescript": "^5.6.0",
    "vitest": "^2.1.0"
  }
}
```

`tsconfig.json`:

```json
{
  "compilerOptions": {
    "baseUrl": ".",
    "target": "ES2018",
    "module": "ESNext",
    "moduleResolution": "node",
    "lib": ["DOM", "ES2018", "ES2020.String"],
    "strict": true,
    "noImplicitAny": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "isolatedModules": true,
    "resolveJsonModule": true,
    "types": ["node"],
    "noEmit": true
  },
  "include": ["src", "tests"]
}
```

`esbuild.config.mjs`:

```js
import esbuild from "esbuild";
const production = process.argv[2] === "production";
const options = {
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron"],
  format: "cjs",
  target: "es2018",
  logLevel: "info",
  sourcemap: production ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
};
if (production) await esbuild.build(options);
else { const ctx = await esbuild.context(options); await ctx.watch(); console.log("esbuild: watching…"); }
```

`vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";
import { resolve } from "node:path";
export default defineConfig({
  resolve: { alias: { obsidian: resolve(__dirname, "tests/mocks/obsidian.ts") } },
  test: { environment: "node", include: ["tests/**/*.test.ts"], setupFiles: ["tests/setup.ts"] },
});
```

`manifest.json`:

```json
{
  "id": "cloudflare-vault-sync",
  "name": "Cloudflare R2 Vault Sync",
  "version": "0.1.0",
  "minAppVersion": "1.13.0",
  "description": "Sync your vault across desktop and mobile through a private Cloudflare R2 bucket you choose.",
  "author": "Giljae Joo",
  "authorUrl": "https://github.com/giljae",
  "isDesktopOnly": false
}
```

`versions.json`: `{ "0.1.0": "1.13.0" }`
`styles.css`: `/* filled in Task 21 */`
`.gitignore`: `node_modules\nmain.js\n*.log\n.DS_Store\n`

`tests/mocks/obsidian.ts` and `tests/setup.ts`: minimal module that exports stubs for the symbols tests import (add symbols as later tasks need them; start with an empty object plus `export {}`). Task 17–20 extend it.

- [ ] **Step 4: Write `src/constants.ts` and `src/types.ts`**

`src/constants.ts` exports the Global Constraints constants and `r2Endpoint`. `src/types.ts` exports every type listed in the Interfaces block and `DEFAULT_SETTINGS` with the verbatim defaults.

- [ ] **Step 5: Run tests and typecheck**

Run: `npx vitest run tests/constants.test.ts && npx tsc --noEmit`
Expected: PASS, no type errors.

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "chore: scaffold plugin with constants and shared types"
```

---

## Task 2: Default prefix from the vault name

**Files:**
- Create: `src/util/vault-name.ts`
- Test: `tests/util/vault-name.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `vaultNameToPrefix(vaultName: string): string`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { vaultNameToPrefix } from "../../src/util/vault-name";

describe("vaultNameToPrefix", () => {
  it("slugifies a vault name", () => {
    expect(vaultNameToPrefix("My Notes")).toBe("my-notes");
    expect(vaultNameToPrefix("Daily/Journal")).toBe("daily-journal");
    expect(vaultNameToPrefix("  spaced  ")).toBe("spaced");
  });
  it("falls back when the name has no usable characters", () => {
    expect(vaultNameToPrefix("***")).toBe("vault");
    expect(vaultNameToPrefix("")).toBe("vault");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/util/vault-name.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `vaultNameToPrefix`**

Lowercase; replace runs of non `[a-z0-9]` with a single `-`; trim leading/trailing `-`; return `"vault"` when empty.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/util/vault-name.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/util/vault-name.ts tests/util/vault-name.test.ts
git commit -m "feat: derive default bucket prefix from vault name"
```

---

## Task 3: Sync exclusions

**Files:**
- Create: `src/util/exclude.ts`
- Test: `tests/util/exclude.test.ts`

**Interfaces:**
- Consumes: `RESERVED_DIR` from Task 1.
- Produces: `matchesGlob(path: string, pattern: string): boolean`, `isExcluded(path: string, patterns: string[]): boolean`, `configExcludePatterns(configDir: string, includeConfig: boolean): string[]`, `defaultExcludePatterns(configDir: string, includeConfig: boolean): string[]`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { matchesGlob, isExcluded, defaultExcludePatterns } from "../../src/util/exclude";

describe("exclude", () => {
  it("matches globs where * spans slashes", () => {
    expect(matchesGlob(".obsidian/app.json", ".obsidian/*")).toBe(true);
    expect(matchesGlob("notes/a.md", "notes/*")).toBe(true);
    expect(matchesGlob("other/a.md", "notes/*")).toBe(false);
  });
  it("excludes OS junk, the reserved dir, and the config dir by default", () => {
    const patterns = defaultExcludePatterns(".obsidian", false);
    for (const p of [".DS_Store", "sub/Thumbs.db", ".trash/x", ".r2sync/tomb/a.json", ".obsidian/app.json"])
      expect(isExcluded(p, patterns)).toBe(true);
    expect(isExcluded("notes/a.md", patterns)).toBe(false);
  });
  it("keeps the config dir but drops volatile files when included", () => {
    const patterns = defaultExcludePatterns(".obsidian", true);
    expect(isExcluded(".obsidian/app.json", patterns)).toBe(false);
    expect(isExcluded(".obsidian/workspace.json", patterns)).toBe(true);
    expect(isExcluded(".obsidian/plugins/x/data.json", patterns)).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/util/exclude.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Port `src/util/exclude.ts`**

Bring `matchesGlob`, `isExcluded`, `configExcludePatterns`, `defaultExcludePatterns` from `obsidian-github-sync` unchanged, and add `.r2sync` and `.r2sync/*` to the `defaultExcludePatterns` output.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/util/exclude.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/util/exclude.ts tests/util/exclude.test.ts
git commit -m "feat: port sync exclusion rules"
```

---

## Task 4: Cross-platform path safety

**Files:**
- Create: `src/util/path-safety.ts`
- Test: `tests/util/path-safety.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `UnsafeKind`, `UnsafePath`, `findUnsafePaths(paths: string[]): UnsafePath[]`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { findUnsafePaths } from "../../src/util/path-safety";

describe("findUnsafePaths", () => {
  it("flags a case-only collision on both paths", () => {
    const out = findUnsafePaths(["Note.md", "note.md"]);
    expect(out.map((u) => u.path).sort()).toEqual(["Note.md", "note.md"]);
    expect(out.every((u) => u.kind === "case-collision")).toBe(true);
  });
  it("flags Windows-invalid names, trailing dots, and non-NFC names", () => {
    expect(findUnsafePaths(["a:b.md"])[0].kind).toBe("windows-invalid");
    expect(findUnsafePaths(["trail."])[0].kind).toBe("windows-invalid");
    expect(findUnsafePaths(["Cafe\u0301.md"]).some((u) => u.kind === "non-nfc")).toBe(true);
  });
  it("returns nothing for safe paths", () => {
    expect(findUnsafePaths(["notes/A.md", "assets/pic.png"])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/util/path-safety.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Port `src/util/path-safety.ts` unchanged** from `obsidian-github-sync`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/util/path-safety.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/util/path-safety.ts tests/util/path-safety.test.ts
git commit -m "feat: port cross-platform path safety checks"
```

---

## Task 5: Conflict diff

**Files:**
- Create: `src/util/conflict-diff.ts`
- Test: `tests/util/conflict-diff.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `DiffKind`, `DiffLine`, `diffLines(a: string, b: string): DiffLine[]`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { diffLines } from "../../src/util/conflict-diff";

describe("diffLines", () => {
  it("marks removed and added lines around shared context", () => {
    const out = diffLines("# A\ntime 3pm\n", "# A\ntime 4pm\n");
    expect(out.filter((l) => l.kind === "removed").map((l) => l.text)).toEqual(["time 3pm"]);
    expect(out.filter((l) => l.kind === "added").map((l) => l.text)).toEqual(["time 4pm"]);
  });
  it("returns only same lines for identical text", () => {
    expect(diffLines("a\n", "a\n").every((l) => l.kind === "same")).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/util/conflict-diff.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Port `src/util/conflict-diff.ts` unchanged** from `obsidian-github-sync`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/util/conflict-diff.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/util/conflict-diff.ts tests/util/conflict-diff.test.ts
git commit -m "feat: port line diff for the conflict modal"
```

---

## Task 6: Hashing primitives

**Files:**
- Create: `src/crypto/hash.ts`
- Test: `tests/crypto/hash.test.ts`

**Interfaces:**
- Consumes: `hash-wasm`.
- Produces: `sha256Hex(data: Uint8Array | string): Promise<string>`, `hmacSha256(key: Uint8Array, data: string): Promise<Uint8Array>`, `toHex(bytes: Uint8Array): string`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { sha256Hex, hmacSha256, toHex } from "../../src/crypto/hash";

describe("hash", () => {
  it("matches the SHA-256 vector for empty and binary input", async () => {
    expect(await sha256Hex(new Uint8Array())).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    expect(await sha256Hex(new Uint8Array([0x00, 0xff, 0x10]))).toBe(
      "2da45f2cd1f9c8e69a67abf7a6b26c282533d0a7686787a9533265418680d4d2"
    );
  });
  it("matches the HMAC-SHA256 RFC 4231 case 1 vector", async () => {
    const key = new Uint8Array(20).fill(0x0b);
    expect(toHex(await hmacSha256(key, "Hi There"))).toBe(
      "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7"
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/crypto/hash.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/crypto/hash.ts`**

`sha256Hex`: use `crypto.subtle.digest("SHA-256", …)` when `globalThis.crypto?.subtle` exists, else `hash-wasm`'s `sha256`. `hmacSha256`: `crypto.subtle.importKey`/`sign` when available, else `hash-wasm`'s `createHMAC(sha256, key)`; return raw bytes. `toHex`: lowercase, zero-padded.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/crypto/hash.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/crypto/hash.ts tests/crypto/hash.test.ts
git commit -m "feat: add SHA-256 and HMAC primitives"
```

---

## Task 7: Endpoint building and R2 error classification

**Files:**
- Create: `src/r2/endpoint.ts`, `src/r2/errors.ts`
- Test: `tests/r2/endpoint.test.ts`, `tests/r2/errors.test.ts`

**Interfaces:**
- Consumes: `R2Config`, `r2Endpoint` from Task 1.
- Produces: `endpointHost(config: R2Config): string`, `encodeKey(key: string): string`, `joinPrefix(prefix: string, path: string): string`, `stripPrefix(prefix: string, key: string): string | null`, `objectUrl(config: R2Config, key: string): string`, `canonicalPath(config: R2Config, key: string): string`, `listUrl(config: R2Config, opts?: { prefix?: string; continuationToken?: string; maxKeys?: number }): string`; `R2Error`, `isPreconditionFailed(err: unknown): boolean`, `isNotFound(err: unknown): boolean`, `isAuthError(err: unknown): boolean`, `classifyR2Error(err: unknown): string`.

- [ ] **Step 1: Write the failing tests**

`tests/r2/endpoint.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { objectUrl, canonicalPath, joinPrefix, stripPrefix, encodeKey } from "../../src/r2/endpoint";
import type { R2Config } from "../../src/types";

const base: R2Config = {
  accountId: "acct", bucket: "my-bucket", prefix: "vault",
  accessKeyId: "AK", secretAccessKey: "SK", region: "auto", endpoint: "", pathStyle: false,
};

describe("endpoint", () => {
  it("builds virtual-hosted URLs with per-segment encoding", () => {
    expect(objectUrl(base, "vault/notes/a b.md")).toBe(
      "https://my-bucket.acct.r2.cloudflarestorage.com/vault/notes/a%20b.md"
    );
    expect(encodeKey("a/b+c")).toBe("a/b%2Bc");
  });
  it("builds path-style URLs when overridden", () => {
    const cfg = { ...base, pathStyle: true, endpoint: "https://minio.local:9000" };
    expect(objectUrl(cfg, "k")).toBe("https://minio.local:9000/my-bucket/k");
    expect(canonicalPath(cfg, "k")).toBe("/my-bucket/k");
  });
  it("joins and strips prefixes without doubling slashes", () => {
    expect(joinPrefix("vault", "a.md")).toBe("vault/a.md");
    expect(joinPrefix("", "a.md")).toBe("a.md");
    expect(stripPrefix("vault", "vault/a.md")).toBe("a.md");
    expect(stripPrefix("vault", "vault")).toBeNull();
  });
});
```

`tests/r2/errors.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { R2Error, isPreconditionFailed, isNotFound, classifyR2Error } from "../../src/r2/errors";

describe("r2 errors", () => {
  it("classifies status codes", () => {
    expect(isPreconditionFailed(new R2Error("x", 412, "PreconditionFailed"))).toBe(true);
    expect(isNotFound(new R2Error("x", 404, "NoSuchKey"))).toBe(true);
    expect(classifyR2Error(new R2Error("bad key", 403, "SignatureDoesNotMatch"))).toMatch(/credential|key|signature/i);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/r2`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement `src/r2/endpoint.ts` and `src/r2/errors.ts`**

`endpointHost`: when `config.endpoint` is set, parse and use its host (strip scheme); else strip scheme from `r2Endpoint(config.accountId)`. `objectUrl`: virtual-hosted = `https://${bucket}.${host}/${encodeKey(key)}`; path-style = `${scheme}://${host}/${bucket}/${encodeKey(key)}`. `canonicalPath` returns the same path used in the URL (needed by SigV4). `listUrl`: `https://${bucket}.${host}/` (virtual) or `/${bucket}` (path-style) with sorted query `list-type=2`, optional `prefix`, `continuation-token`, `max-keys`. `encodeKey`: split on `/`, `encodeURIComponent` each segment, rejoin with `/`.

`R2Error` carries `status` and `code`. `classifyR2Error` returns friendly messages for the codes `SignatureDoesNotMatch`, `InvalidAccessKeyId`, `NoSuchBucket`, `AccessDenied`, `PreconditionFailed`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/r2`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/r2/endpoint.ts src/r2/errors.ts tests/r2
git commit -m "feat: add R2 endpoint builder and error classification"
```

---

## Task 8: AWS SigV4 signing

**Files:**
- Create: `src/r2/sigv4.ts`
- Test: `tests/r2/sigv4.test.ts`

**Interfaces:**
- Consumes: `sha256Hex`, `hmacSha256`, `toHex` (Task 6).
- Produces: `SignInput`, `deriveSigningKey(secret: string, dateStamp: string, region: string, service: string): Promise<Uint8Array>`, `signRequest(input: SignInput): Promise<Record<string, string>>` (returns the complete header set including `host`, `x-amz-date`, `x-amz-content-sha256`, `Authorization`).

- [ ] **Step 1: Write the failing test (published AWS vector)**

```ts
import { describe, it, expect } from "vitest";
import { signRequest } from "../../src/r2/sigv4";

// AWS "Signature Calculations … Single Chunk" GET example.
describe("signRequest", () => {
  it("reproduces the AWS SigV4 example signature", async () => {
    const headers = await signRequest({
      method: "GET",
      url: "https://examplebucket.s3.amazonaws.com/test.txt",
      headers: { range: "bytes=0-9" },
      payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      region: "us-east-1",
      service: "s3",
      now: new Date("2013-05-24T00:00:00Z"),
    });
    expect(headers["x-amz-date"]).toBe("20130524T000000Z");
    expect(headers["Authorization"]).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request," +
        "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date," +
        "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/r2/sigv4.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/r2/sigv4.ts`**

Canonical request = `METHOD\n<canonical URI>\n<canonical query>\n<canonical headers>\n<signed headers>\n<payload hash>`, where canonical URI is the URL path, the query is sorted by key, headers are lowercased/trimmed/sorted, and `host` is always signed. `deriveSigningKey` chains the four HMACs. String to sign uses scope `<date>/<region>/<service>/aws4_request`. Return the merged headers with a canonical `Authorization`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/r2/sigv4.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/r2/sigv4.ts tests/r2/sigv4.test.ts
git commit -m "feat: implement AWS SigV4 request signing"
```

---

## Task 9: S3 client over `requestUrl`

**Files:**
- Create: `src/r2/client.ts`, `src/r2/http.ts`
- Test: `tests/r2/client.test.ts`

**Interfaces:**
- Consumes: Task 6 hash, Task 7 endpoint/errors, Task 8 sigv4.
- Produces:
  - `type HttpRequest = { url: string; method: string; headers: Record<string,string>; body?: ArrayBuffer | string }`
  - `type HttpResponse = { status: number; headers: Record<string,string>; arrayBuffer: ArrayBuffer }`
  - `type RequestFn = (req: HttpRequest) => Promise<HttpResponse>`
  - `createObsidianRequest(): RequestFn`
  - `class R2Client { constructor(config: R2Config, request: RequestFn); list(opts?): Promise<{ objects: RemoteObject[]; nextToken?: string }>; listAll(prefix?: string): Promise<RemoteObject[]>; head(key: string): Promise<{ etag: string; size: number; lastModified: number; meta: RemoteMeta }>; getBytes(key: string, range?: { start: number; end: number }): Promise<{ bytes: Uint8Array; etag: string }>; put(key: string, body: Uint8Array, opts?: { contentType?: string; meta?: Record<string,string>; ifMatch?: string; ifNoneMatch?: string }): Promise<{ etag: string }>; delete(key: string, opts?: { ifMatch?: string }): Promise<void> }`

- [ ] **Step 1: Write the failing test (mock transport)**

`tests/r2/client.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { R2Client, type RequestFn } from "../../src/r2/client";
import type { R2Config } from "../../src/types";

const config: R2Config = {
  accountId: "acct", bucket: "b", prefix: "", accessKeyId: "AK", secretAccessKey: "SK",
  region: "auto", endpoint: "", pathStyle: false,
};

function recorder(responder: (req: { url: string; method: string; headers: Record<string,string> }) => {
  status: number; headers?: Record<string,string>; body?: string;
}) {
  const calls: { url: string; method: string; headers: Record<string,string> }[] = [];
  const request: RequestFn = async (req) => {
    calls.push({ url: req.url, method: req.method, headers: req.headers });
    const r = responder(req);
    return {
      status: r.status,
      headers: r.headers ?? {},
      arrayBuffer: new TextEncoder().encode(r.body ?? "").buffer,
    };
  };
  return { request, calls };
}

describe("R2Client", () => {
  it("signs and parses a ListObjectsV2 response", async () => {
    const { request, calls } = recorder(() => ({
      status: 200,
      body: `<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated>
        <Contents><Key>vault/a.md</Key><ETag>"abc"</ETag><Size>3</Size><LastModified>2026-01-01T00:00:00.000Z</LastModified></Contents>
      </ListBucketResult>`,
    }));
    const out = await new R2Client(config, request).listAll("vault/");
    expect(out).toEqual([{ key: "vault/a.md", etag: "abc", size: 3, lastModified: Date.parse("2026-01-01T00:00:00.000Z") }]);
    expect(calls[0].url).toContain("list-type=2");
    expect(calls[0].headers["Authorization"]).toMatch(/^AWS4-HMAC-SHA256 /);
  });

  it("throws a typed error on 412 for a conditional PUT", async () => {
    const { request } = recorder(() => ({ status: 412, body: "<Error><Code>PreconditionFailed</Code></Error>" }));
    await expect(
      new R2Client(config, request).put("a.md", new Uint8Array([1]), { ifNoneMatch: "*" })
    ).rejects.toMatchObject({ status: 412 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/r2/client.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/r2/client.ts` and `src/r2/http.ts`**

Each method builds the URL from Task 7, computes `payloadHash` (SHA-256 of the body, or of `""` for bodyless calls), calls `signRequest`, then `request(...)`. Non-2xx throws `R2Error` built from status + the XML `<Code>` (a tiny regex is enough; do not add an XML parser). `list` parses `<Contents>` entries and `NextContinuationToken`. `head` reads `etag`/`content-length`/`last-modified` from headers and maps `x-amz-meta-*` back to `RemoteMeta` via `META_KEYS`. `getBytes` returns the body and the `etag` header; `range` adds a `range` header. `put` sets `content-type` when given, `x-amz-meta-<key>` for each meta entry, and `if-match`/`if-none-match` when given; returns the response `etag`. `createObsidianRequest` wraps `requestUrl({ throw: false })` and maps the fields.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/r2/client.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/r2/client.ts src/r2/http.ts tests/r2/client.test.ts
git commit -m "feat: add S3 client over Obsidian requestUrl"
```

---

## Task 10: Three-way planner (pure decision table)

**Files:**
- Create: `src/sync/planner.ts`
- Test: `tests/sync/planner.test.ts`

**Interfaces:**
- Consumes: `PlanInput`, `SyncPlanItem`, `LocalState`, `RemoteState`, `ConflictMode` (Task 1).
- Produces: `planPath(input: PlanInput): SyncPlanItem`.

- [ ] **Step 1: Write the failing test (full table)**

```ts
import { describe, it, expect } from "vitest";
import { planPath } from "../../src/sync/planner";
import type { PlanInput } from "../../src/types";

const row = (p: Partial<PlanInput>) =>
  planPath({ path: "a.md", local: "L0", remote: "R0", hasBaseline: false, ...p });

describe("planPath — no baseline", () => {
  it("uploads, downloads, and conflicts differing first-seen files", () => {
    expect(row({ local: "L+", remote: "R0" }).action).toBe("upload");
    expect(row({ local: "L0", remote: "R+" }).action).toBe("download");
    expect(row({ local: "L+", remote: "R+", localFingerprint: "x", remoteFingerprint: "x" }).action).toBe("adopt");
    expect(row({ local: "L+", remote: "R+", localFingerprint: "x", remoteFingerprint: "y" })).toMatchObject({ action: "conflict", conflictMode: "both" });
  });
});

describe("planPath — with baseline", () => {
  it("propagates single-sided changes", () => {
    expect(row({ hasBaseline: true, local: "LΔ", remote: "R=" }).action).toBe("upload");
    expect(row({ hasBaseline: true, local: "L=", remote: "RΔ" }).action).toBe("download");
    expect(row({ hasBaseline: true, local: "L0", remote: "R=" }).action).toBe("delete-remote");
    expect(row({ hasBaseline: true, local: "L=", remote: "R0" }).action).toBe("delete-local");
    expect(row({ hasBaseline: true, local: "L0", remote: "R0" }).action).toBe("forget");
  });
  it("conflicts edit/delete asymmetry and diverging edits", () => {
    expect(row({ hasBaseline: true, local: "LΔ", remote: "R0" })).toMatchObject({ action: "conflict", conflictMode: "local-only" });
    expect(row({ hasBaseline: true, local: "L0", remote: "RΔ" })).toMatchObject({ action: "conflict", conflictMode: "remote-only" });
    expect(row({ hasBaseline: true, local: "LΔ", remote: "RΔ", localFingerprint: "x", remoteFingerprint: "y" }).conflictMode).toBe("both");
    expect(row({ hasBaseline: true, local: "LΔ", remote: "RΔ", localFingerprint: "x", remoteFingerprint: "x" }).action).toBe("adopt");
  });
  it("treats a changed remote with no fingerprint as divergence, never adoption", () => {
    expect(row({ hasBaseline: true, local: "L=", remote: "RΔ", remoteFingerprint: undefined }).action).toBe("download");
    expect(row({ hasBaseline: true, local: "LΔ", remote: "RΔ", localFingerprint: "x", remoteFingerprint: undefined }).action).toBe("conflict");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sync/planner.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `planPath`**

Pure function implementing the spec §10.2 table exactly. `fingerprintsMatch` requires both fingerprints defined and equal. Every branch returns a `reason` string.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sync/planner.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sync/planner.ts tests/sync/planner.test.ts
git commit -m "feat: add three-way sync decision table"
```

---

## Task 11: Local base journal

**Files:**
- Create: `src/sync/journal.ts`
- Test: `tests/sync/journal.test.ts`
- Create helper: `tests/helpers/memory-adapter.ts`

**Interfaces:**
- Consumes: `Journal`, `JournalEntry`, `ConflictRecord`, `R2Config` (Task 1); `sha256Hex` (Task 6); `endpointHost` is **not** needed here (destination uses `endpoint||accountId`).
- Produces: `emptyJournal(destination: string): Journal`, `destinationFingerprint(config: R2Config): Promise<string>`, `class JournalStore { constructor(adapter: DataAdapter, journalPath: string); load(): Promise<Journal | null>; save(journal: Journal): Promise<void> }`.

- [ ] **Step 1: Write the memory adapter helper and the failing test**

`tests/helpers/memory-adapter.ts`: a minimal `DataAdapter` over a `Map<string, ArrayBuffer>` implementing `exists`, `read`, `readBinary`, `write`, `writeBinary`, `appendBinary`, `remove`, `stat`, `list`, `mkdir`, `rmdir`, `rename`, `copy`, `getName`, `trashSystem`, `trashLocal`, `process`. (Tests for later tasks reuse it.)

`tests/sync/journal.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { JournalStore, emptyJournal, destinationFingerprint } from "../../src/sync/journal";
import { MemoryAdapter } from "../helpers/memory-adapter";
import type { R2Config } from "../../src/types";

const config: R2Config = { accountId: "a", bucket: "b", prefix: "p", accessKeyId: "", secretAccessKey: "", region: "auto", endpoint: "", pathStyle: false };

describe("JournalStore", () => {
  it("round-trips a journal and returns null before any save", async () => {
    const store = new JournalStore(new MemoryAdapter(), "plugins/cloudflare-vault-sync/journal.json");
    expect(await store.load()).toBeNull();
    const j = emptyJournal(await destinationFingerprint(config));
    j.files["a.md"] = { fp: "h", etag: "e", size: 1, mtime: 2, device: "d", syncedAt: 3 };
    await store.save(j);
    expect((await store.load())!.files["a.md"].fp).toBe("h");
  });
  it("changes the destination fingerprint when bucket or prefix changes", async () => {
    const a = await destinationFingerprint(config);
    expect(await destinationFingerprint({ ...config, prefix: "other" })).not.toBe(a);
    expect(await destinationFingerprint({ ...config, bucket: "other" })).not.toBe(a);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sync/journal.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/sync/journal.ts`**

`destinationFingerprint` = `sha256Hex(`${config.endpoint || ("https://" + config.accountId + ".r2.cloudflarestorage.com")}|${config.bucket}|${config.prefix}`)`. `emptyJournal` = `{ version: JOURNAL_VERSION, destination, files: {}, conflicts: {} }`. `JournalStore.load` returns `null` on a miss or a JSON parse error; `save` writes `JSON.stringify(journal)` via `adapter.write`, creating the parent directory with `mkdir` (ignore "already exists").

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sync/journal.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sync/journal.ts tests/sync/journal.test.ts tests/helpers/memory-adapter.ts
git commit -m "feat: persist the local sync base journal"
```

---

## Task 12: Remote tombstones

**Files:**
- Create: `src/sync/tombstones.ts`
- Test: `tests/sync/tombstones.test.ts`

**Interfaces:**
- Consumes: `R2Client` (Task 9), `sha256Hex` (Task 6), `joinPrefix`/`stripPrefix` (Task 7), `TOMB_DIR`, `TOMBSTONE_MAX_AGE_MS` (Task 1).
- Produces: `interface Tombstone { path: string; deletedAt: number; device: string }`, `tombObjectKey(path: string): Promise<string>` (returns `.r2sync/tomb/<sha256(path)>.json`), `readTombstones(client: R2Client, prefix: string): Promise<Map<string, Tombstone>>`, `writeTombstone(client: R2Client, prefix: string, tomb: Tombstone): Promise<void>`, `pruneTombstones(client: R2Client, prefix: string, now: number, maxAgeMs: number): Promise<number>`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { tombObjectKey, writeTombstone, readTombstones, pruneTombstones } from "../../src/sync/tombstones";
import { FakeR2 } from "../helpers/fake-r2";

describe("tombstones", () => {
  it("writes, reads, and prunes tombstones under the reserved dir", async () => {
    const r2 = new FakeR2();
    await writeTombstone(r2, "vault", { path: "a.md", deletedAt: 100, device: "d1" });
    expect(await tombObjectKey("a.md")).toMatch(/^\.r2sync\/tomb\/[0-9a-f]{64}\.json$/);
    const map = await readTombstones(r2, "vault");
    expect(map.get("a.md")).toEqual({ path: "a.md", deletedAt: 100, device: "d1" });
    // pruning leaves young tombstones and removes old ones
    await writeTombstone(r2, "vault", { path: "old.md", deletedAt: 1, device: "d1" });
    expect(await pruneTombstones(r2, "vault", 1000, 500)).toBe(1);
    expect((await readTombstones(r2, "vault")).has("old.md")).toBe(false);
  });
});
```

- [ ] **Step 2: Create `tests/helpers/fake-r2.ts` and run the test to verify it fails**

`FakeR2` implements enough of `R2Client` for tests: an in-memory `Map<key, { bytes, meta, etag }>` with `list`, `listAll`, `head`, `getBytes`, `put`, `delete`. It must be structurally assignable where the code expects `R2Client` (use `Pick<R2Client, …>` casts only if needed).

Run: `npx vitest run tests/sync/tombstones.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/sync/tombstones.ts`**

`readTombstones` lists the `joinPrefix(prefix, TOMB_DIR + "/")` prefix, reads each object, strips the prefix, parses JSON, and indexes by `path`. `writeTombstone` puts `JSON.stringify(tomb)` at `joinPrefix(prefix, await tombObjectKey(tomb.path))` with `contentType: "application/json"`. `pruneTombstones` reads all, deletes those with `now - deletedAt > maxAgeMs`, and returns the count.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sync/tombstones.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sync/tombstones.ts tests/sync/tombstones.test.ts tests/helpers/fake-r2.ts
git commit -m "feat: add remote deletion tombstones"
```

---

## Task 13: Local file fingerprinting

**Files:**
- Create: `src/sync/fingerprint.ts`
- Test: `tests/sync/fingerprint.test.ts`

**Interfaces:**
- Consumes: `sha256Hex` (Task 6), `DataAdapter`.
- Produces: `interface Fingerprint { fp: string; size: number; mtime: number }`, `fingerprintFile(adapter: DataAdapter, path: string): Promise<Fingerprint>`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "vitest";
import { fingerprintFile } from "../../src/sync/fingerprint";
import { MemoryAdapter } from "../helpers/memory-adapter";

describe("fingerprintFile", () => {
  it("hashes bytes, reports size and mtime, and is binary-safe", async () => {
    const a = new MemoryAdapter();
    await a.writeBinary("pic.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]).buffer);
    const s = await a.stat("pic.png");
    const fp = await fingerprintFile(a, "pic.png");
    expect(fp.size).toBe(6);
    expect(fp.mtime).toBe(s!.mtime);
    expect(fp.fp).toMatch(/^[0-9a-f]{64}$/);
    const again = await fingerprintFile(a, "pic.png");
    expect(again.fp).toBe(fp.fp);
  });
  it("hashes an empty file to the empty SHA-256", async () => {
    const a = new MemoryAdapter();
    await a.writeBinary("empty.md", new ArrayBuffer(0));
    expect((await fingerprintFile(a, "empty.md")).fp).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sync/fingerprint.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `fingerprintFile`**

`stat` for `size`/`mtime`, `readBinary` for the bytes, `sha256Hex(new Uint8Array(buf))` for `fp`. Throw a clear error when `stat` is null.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sync/fingerprint.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sync/fingerprint.ts tests/sync/fingerprint.test.ts
git commit -m "feat: fingerprint local vault files"
```

---

## Task 14: Sync queue (debounce + mutex)

**Files:**
- Create: `src/sync/queue.ts`
- Test: `tests/sync/queue.test.ts`

**Interfaces:**
- Consumes: `SyncResult`, `SyncStatus` (Task 1).
- Produces: `class SyncQueue { constructor(sync: (changed: string[]) => Promise<SyncResult>, opts: { debounceMs: number; onStatus: (status: SyncStatus, detail?: string) => void }); enqueue(path: string): void; flushNow(): Promise<void>; runExclusive<T>(task: () => Promise<T>): Promise<T>; startPeriodic(intervalMs: number): void; stop(): void }`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SyncQueue } from "../../src/sync/queue";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("SyncQueue", () => {
  it("coalesces debounced changes and runs one sync", async () => {
    const calls: string[][] = [];
    const statuses: string[] = [];
    const q = new SyncQueue(
      async (changed) => { calls.push(changed); return { success: true, conflicts: [], skipped: [] }; },
      { debounceMs: 100, onStatus: (s) => statuses.push(s) }
    );
    q.enqueue("a.md"); q.enqueue("b.md");
    await vi.advanceTimersByTimeAsync(150);
    expect(calls).toEqual([["a.md", "b.md"]]);
    expect(statuses).toContain("idle");
    q.stop();
  });
  it("serialises runExclusive behind an in-flight sync", async () => {
    const order: string[] = [];
    const q = new SyncQueue(
      async () => { order.push("sync"); return { success: true, conflicts: [], skipped: [] }; },
      { debounceMs: 0, onStatus: () => {} }
    );
    const a = q.runExclusive(async () => { order.push("first"); });
    const b = q.runExclusive(async () => { order.push("second"); });
    await Promise.all([a, b]);
    expect(order).toEqual(["first", "second"]);
    q.stop();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sync/queue.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Port `src/sync/queue.ts`** from `obsidian-github-sync`, changing the status callbacks from `result.conflictFiles` to `result.conflicts` and passing `changed` through.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sync/queue.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sync/queue.ts tests/sync/queue.test.ts
git commit -m "feat: add debounced serialised sync queue"
```

---

## Task 15: Sync engine

**Files:**
- Create: `src/sync/engine.ts`
- Test: `tests/sync/engine.test.ts`

**Interfaces:**
- Consumes: planner (Task 10), journal (Task 11), tombstones (Task 12), fingerprint (Task 13), `R2Client` (Task 9), `DataAdapter`, `ConflictFile`/`ConflictMode`/`SyncResult` (Task 1), `joinPrefix`/`stripPrefix` (Task 7), `META_KEYS`/`META_SCHEMA`/`RANGE_THRESHOLD`/`RANGE_SIZE`/`MAX_PUSH_ATTEMPTS` (Task 1), `findUnsafePaths` (Task 4), `isExcluded` (Task 3), `diffLines` (Task 5).
- Produces:
  - `interface EngineDeps { adapter: DataAdapter; client: R2Client; journal: JournalStore; config: R2Config; deviceId: string; excludePatterns: string[]; maxUploadBytes: number; now?: () => number; onSkip?: (paths: string[]) => void }`
  - `type ConflictResolution = { kind: "local" } | { kind: "remote" } | { kind: "keep-both" }`
  - `class SyncEngine { constructor(deps: EngineDeps); sync(changed: string[]): Promise<SyncResult>; pull(): Promise<SyncResult>; resolveConflict(path: string, resolution: ConflictResolution): Promise<number>; }`

- [ ] **Step 1: Write the failing tests (scenarios over `MemoryAdapter` + `FakeR2`)**

`tests/sync/engine.test.ts` — build an engine with a `MemoryAdapter`, a `FakeR2`, and a `JournalStore` on a `MemoryAdapter`. Cover:

```ts
// 1. first sync uploads a local-only file and records a journal entry with fp+etag
// 2. a remote-only object downloads
// 3. a local edit uploads; a remote edit downloads
// 4. both edited → conflict(both) with ours/theirs text; nothing is written for that path
// 5. edit-vs-delete → conflict(local-only) / conflict(remote-only)
// 6. local delete removes the remote object AND writes a tombstone
// 7. binary round-trip: bytes in == bytes out, never text-decoded
// 8. case-only collision is reported via onSkip and never uploaded
// 9. an upload whose conditional PUT returns 412 re-plans and retries, then succeeds
// 10. an object whose ETag moved but has no r2sync-fp is treated as RΔ (conflict), not adopted
// 11. a local file above maxUploadBytes is skipped via onSkip, not uploaded, and does not fail the run
// 12. no-baseline + tombstone + existing local file → conflict(remote-only)
```

Each scenario is its own `it(...)` with concrete assertions on the returned `SyncResult` and on the `FakeR2` state.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/sync/engine.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/sync/engine.ts`**

Algorithm per sync:
1. Load the journal; if `destination` mismatches `destinationFingerprint(config)`, warn via `onSkip` and start a fresh base (all local = `L+`, all remote = `R+`).
2. If pending `journal.conflicts` exist, return them as `conflicts` without writing anything.
3. Scan local: `collectSyncableFiles` is not needed here — take `adapter.list` recursively, skip excluded and unsafe paths (report via `onSkip`), and stat each.
4. List remote under `joinPrefix(prefix, "")`, skip the reserved `.r2sync/` prefix, and map keys back with `stripPrefix`.
5. Resolve remote identity: `R=` when listed ETag **and** size equal the base entry; else `head` and compare `r2sync-fp` to the base fp (`R=` when equal, `RΔ` otherwise). Remote objects with no base are `R+`.
6. Classify local (`L0`/`L+`/`L=`/`LΔ`) from the base fp and the current fingerprint.
7. Apply tombstone rule: `L+` (or `L=`) with no base and a matching tombstone → `L0`.
8. `planPath` each union path; execute `upload`/`download`/`delete-local`/`delete-remote`/`adopt`/`forget` (deletes and downloads before uploads), leaving `conflict` paths untouched.
9. Uploads set `r2sync-fp/mtime/device/v` metadata and `If-Match` (base etag) or `If-None-Match: *` (no base). A `412` re-plans that path and retries up to `MAX_PUSH_ATTEMPTS`; a skip over `maxUploadBytes` calls `onSkip`.
10. Downloads above `RANGE_THRESHOLD` fetch `RANGE_SIZE` ranges and `appendBinary`, truncating first with `writeBinary` of the first range; below the threshold use `getBytes` + `writeBinary`. Binary content never goes through `read`/`write`.
11. Update the journal for every executed path and save; collect conflicts into `journal.conflicts` (with `remoteEtag`, `remoteKey`, `mode`) and return them as `ConflictFile[]` (decode `ours`/`theirs` as text only when the file has no NUL byte and a text-like extension; otherwise leave the text empty and rely on the modal's size/mtime display).
12. `resolveConflict`: `local` → re-upload local; `remote` → download remote over local; `keep-both` → rename the local file to the conflict-copy name, download remote to the original path, upload nothing; then clear the conflict and update the journal. Return the remaining conflict count.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/sync/engine.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sync/engine.ts tests/sync/engine.test.ts
git commit -m "feat: add three-way sync engine"
```

---

## Task 16: Status bar

**Files:**
- Create: `src/ui/status-bar.ts`
- Test: `tests/ui/status-bar.test.ts`
- Modify: `tests/mocks/obsidian.ts` (add a minimal `Plugin#addStatusBarItem` returning a fake `HTMLElement` with `setText`/`toggleClass`/`setAttribute`/`onClickEvent`/`addClass`).

**Interfaces:**
- Consumes: `SyncStatus` (Task 1).
- Produces: `class StatusBarItem { constructor(plugin: Plugin); set(status: SyncStatus, detail?: string): void; onClick(cb: () => void): void }`.

- [ ] **Step 1: Write the failing test**

Assert the label text and `is-conflict`/`is-error` classes for `idle`/`conflict`/`error`, using the mock element.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/status-bar.test.ts` — expected FAIL, module not found.

- [ ] **Step 3: Port `src/ui/status-bar.ts`** from `obsidian-github-sync`, changing the labels to the R2 set (`Checking R2…`, `Uploading…`) and the CSS class prefix to `cloudflare-vault-sync-status`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/status-bar.test.ts` — expected PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/status-bar.ts tests/ui/status-bar.test.ts tests/mocks/obsidian.ts
git commit -m "feat: add status bar indicator"
```

---

## Task 17: Conflict modal

**Files:**
- Create: `src/ui/conflict-modal.ts`
- Test: `tests/ui/conflict-modal.test.ts`
- Modify: `tests/mocks/obsidian.ts` (add `Modal`, `Setting`, `App` stubs).

**Interfaces:**
- Consumes: `ConflictFile`, `ConflictMode` (Task 1), `diffLines` (Task 5).
- Produces: `class ConflictModal { constructor(app: App, conflicts: ConflictFile[], onResolve: (path: string, resolution: "local" | "remote" | "keep-both") => Promise<void>); open(): void }`.

- [ ] **Step 1: Write the failing test**

Assert that: for `mode: "both"` there are three choice buttons; for `mode: "local-only"` there are two (Keep this device / Accept deletion); selecting a choice calls `onResolve(path, kind)`; and the modal advances through conflicts and closes after the last one. Drive it through the mock `Modal` element tree.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/conflict-modal.test.ts` — expected FAIL, module not found.

- [ ] **Step 3: Implement `src/ui/conflict-modal.ts`**

Adapt `obsidian-github-sync`'s modal: show `File N of M · path`; render the text diff when both sides have text; render the two columns; buttons per `mode` as above; a size/mtime line; and for deleted sides, a "This side has no file" placeholder. Class prefix `cloudflare-vault-sync-*`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/conflict-modal.test.ts` — expected PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/conflict-modal.ts tests/ui/conflict-modal.test.ts tests/mocks/obsidian.ts
git commit -m "feat: add file-level conflict modal"
```

---

## Task 18: Settings tab

**Files:**
- Create: `src/ui/settings-tab.ts`
- Test: `tests/ui/settings-tab.test.ts`
- Modify: `tests/mocks/obsidian.ts` (`PluginSettingTab`, `Setting` with `addButton`/`addText`/`addToggle`/`addSlider`/`addTextarea`/`setName`/`setDesc`).

**Interfaces:**
- Consumes: `PluginSettings`, `DEFAULT_SETTINGS`, `R2Config` (Task 1); `configExcludePatterns` (Task 3); `PLUGIN_ID` (Task 1).
- Produces: `class CloudflareR2SyncSettingsTab extends PluginSettingTab { constructor(app: App, plugin: CloudflareR2SyncPlugin); getControlValue(key: string): unknown; setControlValue(key: string, value: unknown): Promise<void> }` and a pure helper `connectionStatusLabel(settings: PluginSettings): string` exported for tests.

- [ ] **Step 1: Write the failing test**

Assert `connectionStatusLabel`: empty credentials → `"Not connected"`; all set → `"bucket @ account (prefix)"`. Assert `setControlValue("excludePatterns", "a\nb")` splits into `["a","b"]` and `setControlValue("syncIntervalMinutes", 10)` saves, using a stub plugin object.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/settings-tab.test.ts` — expected FAIL, module not found.

- [ ] **Step 3: Implement `src/ui/settings-tab.ts`**

Declarative settings (mirroring the sibling plugin's `getSettingDefinitions`): a connection group (Account ID, Bucket, Prefix, Access Key ID, Secret Access Key `password` input, Region, advanced Endpoint, advanced Path-style toggle), **Test connection**, **Disconnect**, then Sync schedule / What to sync / Run a sync groups with the defaults from Global Constraints. `setControlValue` seeds/swap config-folder patterns exactly like the sibling plugin. `connectionStatusLabel` is a pure exported function used by the settings row and the test.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/settings-tab.test.ts` — expected PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/settings-tab.ts tests/ui/settings-tab.test.ts tests/mocks/obsidian.ts
git commit -m "feat: add settings tab"
```

---

## Task 19: Plugin entry (`main.ts`)

**Files:**
- Create: `src/main.ts`
- Test: `tests/main.test.ts`
- Modify: `tests/mocks/obsidian.ts` (`Plugin`, `Notice`, `TFile`, `TFolder`, `FileSystemAdapter`, `requestUrl`).

**Interfaces:**
- Consumes: everything above.
- Produces: `export function connectionReady(s: PluginSettings): boolean` and `export function collectSyncableFiles(files: string[], patterns: string[]): string[]` (pure, tested), and the default `CloudflareR2SyncPlugin` class wiring ribbon/status/queue/settings.

- [ ] **Step 1: Write the failing test**

Assert `connectionReady` is false until `accountId`, `bucket`, `accessKeyId`, and `secretAccessKey` are all set; and `collectSyncableFiles` filters excluded paths.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/main.test.ts` — expected FAIL, module not found.

- [ ] **Step 3: Implement `src/main.ts`**

Mirror the sibling plugin's entry: `onload` loads settings (seeding `excludePatterns`), builds the status bar, ribbon (`refresh-cw`), settings tab, command `sync-now`, vault event registration (create/modify/delete/rename), focus/resume pull, periodic timer, and `onLayoutReady` startup sync. Build `R2Config` from settings, a `JournalStore` at `${configDir}/plugins/${PLUGIN_ID}/${JOURNAL_FILENAME}`, a `SyncEngine`, and a `SyncQueue`. `triggerManualSync`, `runFullSync`, `pullRemoteChanges`, `testConnection` (`listAll(prefix).slice(0, 1)`), `disconnect`, and `showConflictModal` (delegating to `SyncEngine.resolveConflict`) as in the sibling plugin. Always exclude `${configDir}/plugins/${PLUGIN_ID}/data.json` and `journal.json`. Platform guard: if `crypto.subtle` is unavailable and `hash-wasm` fails to load, show one Notice and disable sync.

- [ ] **Step 4: Run test and build**

Run: `npx vitest run tests/main.test.ts && npx tsc --noEmit && npm run build`
Expected: tests PASS, no type errors, `main.js` written.

- [ ] **Step 5: Commit**

```bash
git add src/main.ts tests/main.test.ts tests/mocks/obsidian.ts
git commit -m "feat: wire the plugin entry point"
```

---

## Task 20: Full test pass and manual E2E checklist

**Files:**
- Create: `docs/superpowers/plans/e2e-checklist.md`

**Interfaces:**
- Consumes: the built `main.js`.
- Produces: a written checklist.

- [ ] **Step 1: Run the whole suite and typecheck**

Run: `npm test && npx tsc --noEmit && npm run build`
Expected: all PASS, no type errors, `main.js` present.

- [ ] **Step 2: Write the E2E checklist**

`docs/superpowers/plans/e2e-checklist.md` lists the spec §16 manual cases: new bucket + populated vault first upload; second device download; edit propagation; rename + delete (tombstone written); two-device offline edit → modal → converge; wipe/reinstall → no silent resurrection; a ≥ 64 MiB attachment downloads range-wise; a > 256 MiB file is skipped with a warning; `412` race recovers; a case-only collision is skipped; `main.js` loads with no console errors.

- [ ] **Step 3: Commit**

```bash
git add docs/superpowers/plans/e2e-checklist.md
git commit -m "docs: add manual end-to-end checklist"
```

---

## Task 21: README, styles, and release workflow

**Files:**
- Create/Modify: `README.md`, `styles.css`, `.github/workflows/release.yml`

**Interfaces:**
- Consumes: the built plugin.
- Produces: user-facing docs and release automation.

- [ ] **Step 1: Write `styles.css`**

Add the conflict-modal and status-bar classes used in Tasks 16–17 (`cloudflare-vault-sync-status`, `cloudflare-vault-sync-diff`, `cloudflare-vault-sync-conflict-columns`, `is-conflict`, `is-error`, `is-syncing`), modeled on the sibling plugin's stylesheet.

- [ ] **Step 2: Write the README (English)**

Cover the spec §13 and the sibling plugin's structure: what it does and why it is cheap/private; requirements (Obsidian 1.13+, a Cloudflare account, an R2 bucket, an R2 API token with Object Read & Write); quick start (create bucket → create API token → paste Account ID/bucket/prefix/keys → Test connection → sync); how multi-device pairing works (same bucket + prefix); conflict resolution walkthrough including edit/delete; settings reference (every field and default); what is never synced (config dir, OS junk, the plugin's own files, the Secret Key); large-file behavior (max upload size, ranged download); troubleshooting (403 SignatureDoesNotMatch, NoSuchBucket, 412 races, skipped unsafe paths, skipped oversize files, fresh-install tombstone behavior); privacy/network disclosure and how to rotate an R2 token; build-from-source and release steps.

- [ ] **Step 3: Write the release workflow**

`.github/workflows/release.yml` triggered on a tag equal to the `manifest.json` version; build with `npm ci && npm run build`; attach `main.js`, `manifest.json`, `styles.css` to the GitHub release.

- [ ] **Step 4: Verify the build still passes**

Run: `npm run build && npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add README.md styles.css .github/workflows/release.yml
git commit -m "docs: add README, styles, and release workflow"
```

---

## Self-Review

- **Spec coverage:** §5 constraints → Task 1; §8 calls → Tasks 2/11/12/18; §9 layout → Tasks 1–19; §10.2 table → Task 10; §10.4 modal → Task 17; §10.5 tombstones → Tasks 12/15; §11 errors → Tasks 7/15; §12 cross-platform → Tasks 3/4/15; §13 privacy/README → Tasks 18/21; §16 tests → every task plus Task 20.
- **Type consistency:** `SyncResult.conflicts` (not `conflictFiles`) is used in Tasks 10/14/15/17/19; `ConflictResolution` is `"local" | "remote" | "keep-both"` in Tasks 15/17/19; `R2Client` signatures in Tasks 9/12/15 match; `Fingerprint` fields are `fp/size/mtime` in Tasks 13/15.
- **Review Focus tests:** items 1→Tasks 4/15, 2→Tasks 6/15, 3→Tasks 10/15, 4→Tasks 9/15, 5→Tasks 3/6.
- **Deferred (out of scope for this plan):** multipart upload, end-to-end encryption, a remote lock/lease, and a dry-run preview (spec §14).
