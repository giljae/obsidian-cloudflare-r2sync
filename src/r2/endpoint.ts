import { r2Endpoint } from "../constants";
import type { R2Config } from "../types";

/** Host (no scheme) for the configured endpoint. */
export function endpointHost(config: R2Config): string {
  if (config.endpoint) return new URL(config.endpoint).host;
  return new URL(r2Endpoint(config.accountId)).host;
}

function endpointScheme(config: R2Config): string {
  if (config.endpoint) return new URL(config.endpoint).protocol.replace(":", "");
  return "https";
}

/** RFC 3986 percent-encoding, which AWS SigV4 requires (encodes !'()* too). */
export function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/** URI-encode an object key, one path segment at a time (keeping `/`). */
export function encodeKey(key: string): string {
  return key.split("/").map(encodeRfc3986).join("/");
}

/** Join a bucket prefix and a relative path without doubling slashes. */
export function joinPrefix(prefix: string, path: string): string {
  const p = prefix.replace(/^\/+|\/+$/g, "");
  const q = path.replace(/^\/+/, "");
  if (!p) return q;
  if (!q) return p;
  return `${p}/${q}`;
}

/** The vault-relative path for a key, or null when it is outside the prefix. */
export function stripPrefix(prefix: string, key: string): string | null {
  const p = prefix.replace(/^\/+|\/+$/g, "");
  if (!p) return key;
  if (key === p) return null;
  if (key.startsWith(`${p}/`)) return key.slice(p.length + 1);
  return null;
}

export function objectUrl(config: R2Config, key: string): string {
  const scheme = endpointScheme(config);
  const host = endpointHost(config);
  if (config.pathStyle) return `${scheme}://${host}/${config.bucket}/${encodeKey(key)}`;
  return `${scheme}://${config.bucket}.${host}/${encodeKey(key)}`;
}

/** The path component of `objectUrl`, which SigV4 must sign verbatim. */
export function canonicalPath(config: R2Config, key: string): string {
  if (config.pathStyle) return `/${config.bucket}/${encodeKey(key)}`;
  return `/${encodeKey(key)}`;
}

/** RFC 3986 query string, keys sorted, for both the URL and SigV4. */
export function canonicalQuery(params: Record<string, string>): string {
  return Object.keys(params)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(params[k])}`)
    .join("&");
}

export interface ListQuery {
  prefix?: string;
  continuationToken?: string;
  maxKeys?: number;
}

export function listUrl(config: R2Config, opts: ListQuery = {}): string {
  const scheme = endpointScheme(config);
  const host = endpointHost(config);
  const base = config.pathStyle
    ? `${scheme}://${host}/${config.bucket}`
    : `${scheme}://${config.bucket}.${host}`;
  const params: Record<string, string> = { "list-type": "2" };
  if (opts.prefix) params.prefix = opts.prefix;
  if (opts.continuationToken) params["continuation-token"] = opts.continuationToken;
  if (opts.maxKeys !== undefined) params["max-keys"] = String(opts.maxKeys);
  return `${base}?${canonicalQuery(params)}`;
}
