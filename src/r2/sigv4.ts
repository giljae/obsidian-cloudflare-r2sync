import { hmacSha256, sha256Hex, toHex } from "../crypto/hash";
import { DEFAULT_SERVICE } from "../constants";
import { encodeRfc3986 } from "./endpoint";

export interface SignInput {
  method: string;
  /** Full request URL including any query string. */
  url: string;
  /** Extra headers to sign (case-insensitive). `host` is added automatically. */
  headers: Record<string, string>;
  /** Hex SHA-256 of the body, or "UNSIGNED-PAYLOAD". */
  payloadHash: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service?: string;
  now?: Date;
}

function encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** `20130524T000000Z` */
function amzDate(now: Date): string {
  return now.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/[:-]/g, "");
}

export async function deriveSigningKey(
  secret: string,
  dateStamp: string,
  region: string,
  service: string
): Promise<Uint8Array> {
  const kDate = await hmacSha256(encode(`AWS4${secret}`), dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  return hmacSha256(kService, "aws4_request");
}

/**
 * Sign an S3 request with AWS Signature V4. Returns the input headers plus
 * `x-amz-date`, `x-amz-content-sha256`, and `Authorization`. `host` is signed
 * but not returned, because the HTTP client sets it from the URL.
 */
export async function signRequest(input: SignInput): Promise<Record<string, string>> {
  const now = input.now ?? new Date();
  const service = input.service ?? DEFAULT_SERVICE;
  const timestamp = amzDate(now);
  const dateStamp = timestamp.slice(0, 8);
  const url = new URL(input.url);

  // Lowercase, trim, and sort every signed header; always include host.
  const signed: Record<string, string> = { host: url.host };
  for (const [name, value] of Object.entries(input.headers)) {
    signed[name.toLowerCase()] = value.trim();
  }
  signed["x-amz-content-sha256"] = input.payloadHash;
  signed["x-amz-date"] = timestamp;

  const headerNames = Object.keys(signed).sort();
  const canonicalHeaders = headerNames.map((n) => `${n}:${signed[n]}\n`).join("");
  const signedHeaders = headerNames.join(";");

  const queryValues: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    queryValues[key] = value;
  });
  const canonicalQuery = Object.keys(queryValues)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryValues[k])}`)
    .join("&");

  const canonicalRequest = [
    input.method.toUpperCase(),
    url.pathname,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    input.payloadHash,
  ].join("\n");

  const scope = `${dateStamp}/${input.region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    timestamp,
    scope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  const signingKey = await deriveSigningKey(input.secretAccessKey, dateStamp, input.region, service);
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  return {
    ...input.headers,
    "x-amz-date": timestamp,
    "x-amz-content-sha256": input.payloadHash,
    Authorization:
      `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope},` +
      `SignedHeaders=${signedHeaders},Signature=${signature}`,
  };
}
