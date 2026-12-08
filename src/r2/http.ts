import { requestUrl } from "obsidian";
import type { RequestFn } from "./client";

/** The production transport: Obsidian's `requestUrl` (CORS-safe on mobile). */
export function createObsidianRequest(): RequestFn {
  return async (req) => {
    const res = await requestUrl({
      url: req.url,
      method: req.method,
      headers: req.headers,
      body: req.body,
      throw: false,
    });
    return { status: res.status, headers: res.headers, arrayBuffer: res.arrayBuffer };
  };
}
