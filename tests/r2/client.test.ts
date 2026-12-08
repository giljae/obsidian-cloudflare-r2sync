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

describe("R2Client — xml entities", () => {
  it("unescapes XML entities in object keys", async () => {
    const { request } = recorder(() => ({
      status: 200,
      body: `<?xml version="1.0"?><ListBucketResult><Contents><Key>vault/a&amp;b.md</Key><ETag>"x"</ETag><Size>1</Size><LastModified>2026-01-01T00:00:00.000Z</LastModified></Contents></ListBucketResult>`,
    }));
    const out = await new R2Client(config, request).listAll("vault/");
    expect(out[0].key).toBe("vault/a&b.md");
  });
});

describe("R2Client — retry", () => {
  it("retries a transient network error then succeeds", async () => {
    let calls = 0;
    const request: RequestFn = async () => {
      calls += 1;
      if (calls < 3) throw new Error("network down");
      return { status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0) };
    };
    const client = new R2Client(config, request, { retryAttempts: 4, retryBaseMs: 0, sleep: async () => {} });
    await expect(client.head("a.md")).resolves.toBeTruthy();
    expect(calls).toBe(3);
  });

  it("gives up after the configured attempts", async () => {
    let calls = 0;
    const request: RequestFn = async () => {
      calls += 1;
      throw new Error("network down");
    };
    const client = new R2Client(config, request, { retryAttempts: 2, retryBaseMs: 0, sleep: async () => {} });
    await expect(client.head("a.md")).rejects.toThrow();
    expect(calls).toBe(2);
  });

  it("does not retry a 404", async () => {
    let calls = 0;
    const request: RequestFn = async () => {
      calls += 1;
      return { status: 404, headers: {}, arrayBuffer: new TextEncoder().encode("<Error><Code>NoSuchKey</Code></Error>").buffer };
    };
    const client = new R2Client(config, request, { retryAttempts: 4, retryBaseMs: 0, sleep: async () => {} });
    await expect(client.head("a.md")).rejects.toMatchObject({ status: 404 });
    expect(calls).toBe(1);
  });
});

describe("R2Client — error detail", () => {
  it("includes the R2 error message in the thrown error", async () => {
    const { request } = recorder(() => ({
      status: 400,
      body: "<Error><Code>InvalidArgument</Code><Message>Invalid Argument: bad key format</Message></Error>",
    }));
    await expect(new R2Client(config, request).listAll()).rejects.toThrow(/bad key format/);
  });
});

describe("R2Client — failing request context", () => {
  it("names the method and URL in the error", async () => {
    const { request } = recorder(() => ({
      status: 403,
      body: "<Error><Code>SignatureDoesNotMatch</Code><Message>nope</Message></Error>",
    }));
    await expect(new R2Client(config, request).listAll("vault/")).rejects.toThrow(/GET .*list-type=2/);
  });
});
