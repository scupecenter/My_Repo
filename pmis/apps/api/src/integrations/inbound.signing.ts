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
export function timestampFresh(timestamp: string | undefined, nowMs: number): boolean {
  if (!timestamp || !/^[0-9]{9,12}$/.test(timestamp)) return false;
  return Math.abs(nowMs / 1000 - Number(timestamp)) <= INBOUND_SKEW_SECONDS;
}

export const bodySha256 = (rawBody: string): string => createHash("sha256").update(rawBody).digest("hex");

/** True for a nonce the database accepts (8 to 64 URL-safe characters). */
export const nonceOk = (n: string | undefined): n is string => !!n && /^[A-Za-z0-9_-]{8,64}$/.test(n);
