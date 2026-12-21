/** ARCH46-45: circuit breaker state machine (mirrors migration 12645).
 * closed -> open at the failure threshold -> half_open single probe after the
 * timeout -> closed on success, open again on failure. Pure, unit-tested. */
export interface BreakerConfig { enabled: boolean; failureThreshold: number; openSeconds: number }
export const DEFAULT_BREAKER: BreakerConfig = { enabled: true, failureThreshold: 5, openSeconds: 300 };
export type BreakerState = 'closed' | 'open' | 'half_open';
export interface Breaker { state: BreakerState; failures: number; nextProbeAt: number | null }
export const newBreaker = (): Breaker => ({ state: 'closed', failures: 0, nextProbeAt: null });
export function breakerAllow(b: Breaker, now: number, cfg = DEFAULT_BREAKER): { allow: boolean; next: Breaker } {
  if (!cfg.enabled || b.state === 'closed') return { allow: true, next: b };
  if (b.state === 'open' && b.nextProbeAt !== null && b.nextProbeAt <= now)
    return { allow: true, next: { ...b, state: 'half_open' } };
  return { allow: false, next: b };
}
export function breakerRecord(b: Breaker, ok: boolean, now: number, cfg = DEFAULT_BREAKER): Breaker {
  if (ok) return newBreaker();
  const failures = b.failures + 1;
  if (b.state === 'half_open' || failures >= cfg.failureThreshold)
    return { state: 'open', failures, nextProbeAt: now + cfg.openSeconds * 1000 };
  return { ...b, failures };
}
