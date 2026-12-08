import { DEFAULT_SERVICE, META_KEYS } from "../constants";
import { sha256Hex } from "../crypto/hash";
import type { R2Config, RemoteMeta, RemoteObject } from "../types";
import { listUrl, objectUrl } from "./endpoint";
import { R2Error } from "./errors";
import { signRequest } from "./sigv4";

export interface HttpRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: ArrayBuffer | string;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  arrayBuffer: ArrayBuffer;
}

export type RequestFn = (req: HttpRequest) => Promise<HttpResponse>;

export interface RetryOptions {
  retryAttempts?: number;
  retryBaseMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const RETRY_ATTEMPTS = 4;
const RETRY_BASE_MS = 500;

function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export interface PutOptions {
  contentType?: string;
  meta?: Record<string, string>;
  ifMatch?: string;
  ifNoneMatch?: string;
}

export interface ListOptions {
  prefix?: string;
  continuationToken?: string;
  maxKeys?: number;
}

export interface ListResult {
  objects: RemoteObject[];
  nextToken?: string;
}

export interface HeadResult {
  etag: string;
  size: number;
  lastModified: number;
  meta: RemoteMeta;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}

function lowerHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) out[key.toLowerCase()] = value;
  return out;
}

function stripQuotes(value: string): string {
  return value.replace(/^"|"$/g, "");
}

function match(xml: string, re: RegExp): string | undefined {
  const m = xml.match(re);
  return m ? xmlUnescape(m[1]) : undefined;
}

/** Undo the XML entities S3 escapes in keys and tokens. */
function xmlUnescape(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseContents(xml: string): RemoteObject[] {
  const out: RemoteObject[] = [];
  for (const block of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const item = block[1];
    const key = match(item, /<Key>([\s\S]*?)<\/Key>/);
    if (key === undefined) continue;
    out.push({
      key,
      etag: stripQuotes(match(item, /<ETag>([\s\S]*?)<\/ETag>/) ?? ""),
      size: Number(match(item, /<Size>([\s\S]*?)<\/Size>/) ?? "0"),
      lastModified: Date.parse(match(item, /<LastModified>([\s\S]*?)<\/LastModified>/) ?? "") || 0,
    });
  }
  return out;
}

function decodeMeta(headers: Record<string, string>): RemoteMeta {
  const meta: RemoteMeta = {};
  const raw = (key: string) => headers[`x-amz-meta-${key}`];
  const schema = raw(META_KEYS.schema);
  if (schema !== undefined) meta.schema = Number(schema);
  const fingerprint = raw(META_KEYS.fingerprint);
  if (fingerprint !== undefined) meta.fingerprint = fingerprint;
  const mtime = raw(META_KEYS.mtime);
  if (mtime !== undefined) meta.mtime = Number(mtime);
  const device = raw(META_KEYS.device);
  if (device !== undefined) meta.device = device;
  return meta;
}

/** A thin, typed S3 client over an injectable HTTP function. */
export class R2Client {
  constructor(
    private readonly config: R2Config,
    private readonly request: RequestFn,
    private readonly retry: RetryOptions = {}
  ) {}

  private lastRequest?: { method: string; url: string };

  private async sendWithRetry(req: HttpRequest): Promise<HttpResponse> {
    const attempts = this.retry.retryAttempts ?? RETRY_ATTEMPTS;
    const base = this.retry.retryBaseMs ?? RETRY_BASE_MS;
    const sleep = this.retry.sleep ?? ((ms: number) => new Promise<void>((r) => window.setTimeout(r, ms)));
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const res = await this.request(req);
        if (!isTransientStatus(res.status)) return res;
        lastError = new R2Error(`S3 ${res.status}`, res.status);
      } catch (err) {
        lastError = err;
      }
      if (attempt < attempts - 1) {
        await sleep(base * 2 ** attempt + Math.floor(Math.random() * base));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private async signed(
    method: string,
    url: string,
    headers: Record<string, string>,
    body?: Uint8Array
  ): Promise<HttpResponse> {
    const payloadHash = await sha256Hex(body ?? new Uint8Array());
    const signedHeaders = await signRequest({
      method,
      url,
      headers,
      payloadHash,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      region: this.config.region,
      service: DEFAULT_SERVICE,
    });
    this.lastRequest = { method, url };
    return this.sendWithRetry({
      url,
      method,
      headers: signedHeaders,
      body: body ? toArrayBuffer(body) : undefined,
    });
  }

  private ensureOk(res: HttpResponse): void {
    if (res.status >= 200 && res.status < 300) return;
    const body = new TextDecoder().decode(res.arrayBuffer);
    const code = match(body, /<Code>([^<]+)<\/Code>/);
    const detail = match(body, /<Message>([\s\S]*?)<\/Message>/);
    const where = this.lastRequest ? ` on ${this.lastRequest.method} ${this.lastRequest.url}` : "";
    const parts = [`S3 ${res.status}`];
    if (code) parts.push(code);
    if (detail) parts.push(detail);
    throw new R2Error(parts.join(" ") + where, res.status, code);
  }

  async list(opts: ListOptions = {}): Promise<ListResult> {
    const res = await this.signed("GET", listUrl(this.config, opts), {});
    this.ensureOk(res);
    const xml = new TextDecoder().decode(res.arrayBuffer);
    return {
      objects: parseContents(xml),
      nextToken: match(xml, /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/),
    };
  }

  async listAll(prefix = ""): Promise<RemoteObject[]> {
    const out: RemoteObject[] = [];
    let token: string | undefined;
    do {
      const page = await this.list({ prefix, continuationToken: token });
      out.push(...page.objects);
      token = page.nextToken;
    } while (token);
    return out;
  }

  async head(key: string): Promise<HeadResult> {
    const res = await this.signed("HEAD", objectUrl(this.config, key), {});
    this.ensureOk(res);
    const headers = lowerHeaders(res.headers);
    return {
      etag: stripQuotes(headers["etag"] ?? ""),
      size: Number(headers["content-length"] ?? "0"),
      lastModified: Date.parse(headers["last-modified"] ?? "") || 0,
      meta: decodeMeta(headers),
    };
  }

  async getBytes(key: string, range?: { start: number; end: number }): Promise<{ bytes: Uint8Array; etag: string }> {
    const headers: Record<string, string> = {};
    if (range) headers["range"] = `bytes=${range.start}-${range.end}`;
    const res = await this.signed("GET", objectUrl(this.config, key), headers);
    this.ensureOk(res);
    return { bytes: new Uint8Array(res.arrayBuffer), etag: stripQuotes(lowerHeaders(res.headers)["etag"] ?? "") };
  }

  async put(key: string, body: Uint8Array, opts: PutOptions = {}): Promise<{ etag: string }> {
    const headers: Record<string, string> = {};
    if (opts.contentType) headers["content-type"] = opts.contentType;
    if (opts.ifMatch) headers["if-match"] = opts.ifMatch;
    if (opts.ifNoneMatch) headers["if-none-match"] = opts.ifNoneMatch;
    if (opts.meta) {
      for (const [name, value] of Object.entries(opts.meta)) headers[`x-amz-meta-${name}`] = value;
    }
    const res = await this.signed("PUT", objectUrl(this.config, key), headers, body);
    this.ensureOk(res);
    return { etag: stripQuotes(lowerHeaders(res.headers)["etag"] ?? "") };
  }

  async delete(key: string, opts: { ifMatch?: string } = {}): Promise<void> {
    const headers: Record<string, string> = {};
    if (opts.ifMatch) headers["if-match"] = opts.ifMatch;
    const res = await this.signed("DELETE", objectUrl(this.config, key), headers);
    this.ensureOk(res);
  }
}
