import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Replay window: a request older (or newer) than this many seconds is refused. */
export const INBOUND_SKEW_SECONDS = 300;

/** HMAC-SHA256 over `<timestamp>.<nonce>.<raw body>`, hex. The sender recomputes it with its own key. */
export function signInbound(secret: string, timestamp: string, nonce: string, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${nonce}.${rawBody}`).digest("hex");
}

/** The header value is `sha256=<hex>`. Compared in constant time. */
export function verifyInbound(secret: string, timestamp: string, nonce: string, rawBody: string, header: string | undefined): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const got = Buffer.from(header.slice(7), "utf8");
  const want = Buffer.from(signInbound(secret, timestamp, nonce, rawBody), "utf8");
  return got.length === want.length && timingSafeEqual(got, want);
}

/** True when the unix-seconds timestamp is a plain integer within the skew of `nowMs`. */
export function timestampFresh(timestamp: string | undefined, nowMs: number, windowSeconds: number = INBOUND_SKEW_SECONDS): boolean {
  if (!timestamp || !/^[0-9]{9,12}$/.test(timestamp)) return false;
  const w = Number.isFinite(windowSeconds) && windowSeconds >= 60 && windowSeconds <= 900 ? windowSeconds : INBOUND_SKEW_SECONDS;
  return Math.abs(nowMs / 1000 - Number(timestamp)) <= w;
}

export const bodySha256 = (rawBody: string): string => createHash("sha256").update(rawBody).digest("hex");

/** True for a nonce the database accepts (8 to 64 URL-safe characters). */
export const nonceOk = (n: string | undefined): n is string => !!n && /^[A-Za-z0-9_-]{8,64}$/.test(n);

/** The most one file may weigh (also the raw parser limit). */
export const INBOUND_FILE_MAX_BYTES = 8 * 1024 * 1024;

/**
 * Cheap check of a file push BEFORE its body is read: a declared size over the cap, or a missing/stale header, is answered at once so a stranger
 * cannot make the server buffer 8 MB. The signature itself needs the whole body (it covers the file hash) and is checked after.
 * Returns the http status to answer, or null to let the request through.
 */
export function inboundFilePrecheck(headers: Record<string, string | string[] | undefined>, nowMs: number): 401 | 413 | null {
  const h = (n: string): string | undefined => {
    const v = headers[n];
    return Array.isArray(v) ? v[0] : v;
  };
  const len = h("content-length");
  if (!len || !/^[0-9]{1,10}$/.test(len)) return 401;
  if (Number(len) > INBOUND_FILE_MAX_BYTES) return 413;
  const key = h("x-workspace-key");
  const ts = h("x-workspace-timestamp");
  const nonce = h("x-workspace-nonce");
  const sig = h("x-workspace-signature");
  if (!key || !timestampFresh(ts, nowMs) || !nonceOk(nonce) || !nonceOk(h("x-inbound-request"))) return 401;
  if (!/^sha256=[0-9a-f]{64}$/i.test(sig ?? "") || !/^[0-9a-f]{64}$/i.test(h("x-inbound-sha256") ?? "")) return 401;
  return null;
}

/** A small per-address counter used before the body is read (the service keeps its own, after). */
export function createPreLimiter(perMinute: number, now: () => number = Date.now): (key: string) => boolean {
  const hits = new Map<string, number[]>();
  return (key) => {
    const t = now();
    const recent = (hits.get(key) ?? []).filter((x) => t - x < 60_000);
    if (recent.length >= perMinute) {
      hits.set(key, recent);
      return false;
    }
    recent.push(t);
    hits.set(key, recent);
    if (hits.size > 5000) for (const [k, v] of hits) if (v.every((x) => t - x >= 60_000)) hits.delete(k);
    return true;
  };
}
