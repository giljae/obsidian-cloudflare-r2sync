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
