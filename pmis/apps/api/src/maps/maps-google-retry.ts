/**
 * Retry policy for Google Maps calls (point 46): a read (GET) that Google
 * answers 429/5xx, or that never answers (network/timeout, status null), is
 * retried at most twice with a short growing backoff, so a transient Google
 * failure does not surface as a broken map. A POST (Places/Routes) is never
 * retried: it is billed per call and not idempotent, so a retry could charge
 * twice for one user action. A definitive answer (2xx/4xx other than 429) is
 * never retried.
 */
export const GOOGLE_MAX_RETRIES = 2;

export function shouldRetryGoogle(method: "GET" | "POST", status: number | null, attempt: number): boolean {
  if (method !== "GET" || attempt >= GOOGLE_MAX_RETRIES) return false;
  return status === null || status === 429 || status >= 500;
}

/** Backoff before retry number `attempt` (0-based): 250ms, then 750ms, capped at 2s. */
export function googleRetryDelayMs(attempt: number): number {
  return Math.min(250 * 3 ** attempt, 2000);
}
