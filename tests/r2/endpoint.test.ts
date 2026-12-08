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

describe("RFC 3986 encoding", () => {
  it("percent-encodes the characters encodeURIComponent leaves out", () => {
    expect(encodeKey("a'b(c)d!e*f.md")).toBe("a%27b%28c%29d%21e%2Af.md");
    expect(encodeKey("Pasted image '스킬'.md")).toBe("Pasted%20image%20%27%EC%8A%A4%ED%82%AC%27.md");
  });
});
