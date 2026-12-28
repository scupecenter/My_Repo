import { z } from 'zod';

/**
 * Circuit breaker per integration (migration 99994, architecture item 45).
 * The state machine lives in the database (integration_circuit_breakers,
 * one row per integration key) so every API/worker instance shares it;
 * this module owns the settings shape and the pure transition rules the
 * SQL doors implement, so both sides agree and the rules are unit-tested
 * without a database.
 *
 * closed: calls flow; `failure_threshold` consecutive failures open it.
 * open: calls fail fast for `open_seconds`; a claimed delivery is
 * deferred without burning an attempt.
 * half_open: at most `half_open_probes` probe calls; `success_threshold`
 * probe successes close it, one probe failure re-opens it. A probe batch
 * with no recorded outcome for 2 minutes is stale (the sender died after
 * allow, before record): one fresh probe is admitted instead of locking
 * half-open until a manual admin reset.
 */
export const CIRCUIT_STALE_PROBE_MS = 120_000;
export const circuitSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  failure_threshold: z.number().int().min(1).max(100).default(5),
  open_seconds: z.number().int().min(5).max(86400).default(60),
  half_open_probes: z.number().int().min(1).max(10).default(1),
  success_threshold: z.number().int().min(1).max(10).default(1),
  alert: z.boolean().default(true),
}).strict();
export type CircuitSettings = z.infer<typeof circuitSettingsSchema>;

const CIRCUIT_DEFAULTS: CircuitSettings = {
  enabled: true, failure_threshold: 5, open_seconds: 60,
  half_open_probes: 1, success_threshold: 1, alert: true,
};

/** Resolve stored settings (any shape) to the safe, ranged settings. */
export function circuitSettings(raw: unknown): CircuitSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (k: string, d: number, lo: number, hi: number) => {
    const v = typeof r[k] === 'number' && Number.isFinite(r[k]) ? Math.trunc(r[k] as number) : d;
    return Math.min(Math.max(v, lo), hi);
  };
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : CIRCUIT_DEFAULTS.enabled,
    failure_threshold: num('failure_threshold', CIRCUIT_DEFAULTS.failure_threshold, 1, 100),
    open_seconds: num('open_seconds', CIRCUIT_DEFAULTS.open_seconds, 5, 86400),
    half_open_probes: num('half_open_probes', CIRCUIT_DEFAULTS.half_open_probes, 1, 10),
    success_threshold: num('success_threshold', CIRCUIT_DEFAULTS.success_threshold, 1, 10),
    alert: typeof r.alert === 'boolean' ? r.alert : CIRCUIT_DEFAULTS.alert,
  };
}

export type CircuitState = 'closed' | 'open' | 'half_open' | 'disabled';

export interface CircuitSnapshot {
  state: Exclude<CircuitState, 'disabled'>;
  consecutiveFailures: number;
  halfOpenProbes: number;
  halfOpenSuccesses: number;
  openedAtMs: number | null;
  /** Last allow/record transition; drives stale-probe recovery. */
  updatedAtMs?: number | null;
}

export const CLOSED_SNAPSHOT: CircuitSnapshot = {
  state: 'closed', consecutiveFailures: 0, halfOpenProbes: 0,
  halfOpenSuccesses: 0, openedAtMs: null, updatedAtMs: null,
};

/** May a call proceed at `nowMs`? Mirrors integration_circuit_allow. */
export function circuitAllow(
  snap: CircuitSnapshot, cfg: CircuitSettings, nowMs: number,
): { allowed: boolean; state: CircuitState; retryAfterSeconds: number; next: CircuitSnapshot } {
  if (!cfg.enabled) return { allowed: true, state: 'disabled', retryAfterSeconds: 0, next: snap };
  if (snap.state === 'closed') return { allowed: true, state: 'closed', retryAfterSeconds: 0, next: snap };
  if (snap.state === 'open') {
    const retryAfter = Math.ceil(((snap.openedAtMs ?? nowMs) + cfg.open_seconds * 1000 - nowMs) / 1000);
    if (retryAfter > 0) return { allowed: false, state: 'open', retryAfterSeconds: retryAfter, next: snap };
    return {
      allowed: true, state: 'half_open', retryAfterSeconds: 0,
      next: { ...snap, state: 'half_open', halfOpenProbes: 1, halfOpenSuccesses: 0, updatedAtMs: nowMs },
    };
  }
  if (snap.halfOpenProbes >= cfg.half_open_probes) {
    // Stale probe batch: admitted probes never recorded an outcome (sender
    // died between allow and record). Recover with one fresh probe; proven
    // probe successes are kept.
    if (snap.updatedAtMs != null && nowMs - snap.updatedAtMs >= CIRCUIT_STALE_PROBE_MS) {
      return {
        allowed: true, state: 'half_open', retryAfterSeconds: 0,
        next: { ...snap, halfOpenProbes: 1, updatedAtMs: nowMs },
      };
    }
    return { allowed: false, state: 'half_open', retryAfterSeconds: cfg.open_seconds, next: snap };
  }
  return {
    allowed: true, state: 'half_open', retryAfterSeconds: 0,
    next: { ...snap, halfOpenProbes: snap.halfOpenProbes + 1, updatedAtMs: nowMs },
  };
}

/** Record one outcome. Mirrors integration_circuit_record. */
export function circuitRecord(
  snap: CircuitSnapshot, cfg: CircuitSettings, ok: boolean, nowMs: number,
): { state: CircuitState; transitioned: boolean; next: CircuitSnapshot } {
  if (!cfg.enabled) return { state: 'disabled', transitioned: false, next: snap };
  if (ok) {
    if (snap.state === 'half_open' && snap.halfOpenSuccesses + 1 < cfg.success_threshold) {
      return {
        state: 'half_open', transitioned: false,
        next: { ...snap, halfOpenSuccesses: snap.halfOpenSuccesses + 1, updatedAtMs: nowMs },
      };
    }
    return { state: 'closed', transitioned: snap.state !== 'closed', next: { ...CLOSED_SNAPSHOT, updatedAtMs: nowMs } };
  }
  if (snap.state === 'half_open' || snap.consecutiveFailures + 1 >= cfg.failure_threshold) {
    return {
      state: 'open', transitioned: snap.state !== 'open',
      next: {
        state: 'open', consecutiveFailures: snap.consecutiveFailures + 1,
        halfOpenProbes: 0, halfOpenSuccesses: 0, openedAtMs: nowMs, updatedAtMs: nowMs,
      },
    };
  }
  return {
    state: snap.state, transitioned: false,
    next: { ...snap, consecutiveFailures: snap.consecutiveFailures + 1, updatedAtMs: nowMs },
  };
}
