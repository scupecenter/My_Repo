/**
 * ARCH46-21: shipped external monitoring — an independent channel that does not
 * depend on the thing that failed. The system pings an admin-configured external
 * monitor (dead-man heartbeat: silence itself alerts there) and, on sustained
 * failure, posts to a separate admin-configured alert webhook. Both URLs are
 * credentials: sealed at rest, never returned, never logged, never in a payload.
 * Pure rules only; transport and storage live in external-monitor.service.ts and
 * migration 12621. Off by default; activation is data-only (URLs + switch).
 */
export interface ExternalMonitorSettings {
  enabled: boolean;
  heartbeat_interval_minutes: number;
  failure_threshold: number;
  alert_cooldown_minutes: number;
  escalation_after_minutes: number;
  escalation_repeat_minutes: number;
  escalation_max_repeats: number;
  retention_days: number;
  timeout_ms: number;
  alert_on_recovery: boolean;
  include_health_words: boolean;
}

export const EXTERNAL_MONITOR_DEFAULTS: ExternalMonitorSettings = {
  enabled: false,
  heartbeat_interval_minutes: 5,
  failure_threshold: 3,
  alert_cooldown_minutes: 60,
  escalation_after_minutes: 60,
  escalation_repeat_minutes: 240,
  escalation_max_repeats: 3,
  retention_days: 90,
  timeout_ms: 5000,
  alert_on_recovery: true,
  include_health_words: true,
};

const RANGES: Record<string, [number, number]> = {
  heartbeat_interval_minutes: [1, 60],
  failure_threshold: [1, 100],
  alert_cooldown_minutes: [1, 10080],
  escalation_after_minutes: [5, 10080],
  escalation_repeat_minutes: [15, 10080],
  escalation_max_repeats: [0, 20],
  retention_days: [7, 3650],
  timeout_ms: [500, 30000],
};
const BOOLS = ['enabled', 'alert_on_recovery', 'include_health_words'] as const;

/** Merge a partial save over current values, clamping numbers; unknown keys and wrong types refuse. */
export function normaliseExternalMonitorSettings(
  input: Record<string, unknown>,
  current: ExternalMonitorSettings = EXTERNAL_MONITOR_DEFAULTS,
): ExternalMonitorSettings {
  const out: ExternalMonitorSettings = { ...current };
  for (const [k, v] of Object.entries(input)) {
    if ((BOOLS as readonly string[]).includes(k)) {
      if (typeof v !== 'boolean') throw new Error(`invalid external monitoring settings: ${k} is true or false`);
      if (k === 'enabled') out.enabled = v;
      else if (k === 'alert_on_recovery') out.alert_on_recovery = v;
      else out.include_health_words = v;
    } else if (k in RANGES) {
      if (typeof v !== 'number' || !Number.isInteger(v)) throw new Error(`invalid external monitoring settings: ${k} is a whole number`);
      const [lo, hi] = RANGES[k] as [number, number];
      const clamped = Math.min(hi, Math.max(lo, v));
      if (k === 'heartbeat_interval_minutes') out.heartbeat_interval_minutes = clamped;
      else if (k === 'failure_threshold') out.failure_threshold = clamped;
      else if (k === 'alert_cooldown_minutes') out.alert_cooldown_minutes = clamped;
      else if (k === 'escalation_after_minutes') out.escalation_after_minutes = clamped;
      else if (k === 'escalation_repeat_minutes') out.escalation_repeat_minutes = clamped;
      else if (k === 'escalation_max_repeats') out.escalation_max_repeats = clamped;
      else if (k === 'retention_days') out.retention_days = clamped;
      else out.timeout_ms = clamped;
    } else {
      throw new Error(`unknown external monitoring settings: ${k}`);
    }
  }
  return out;
}

/** The monitor/alert URL is itself the credential, so https with a real host only. */
export function isExternalMonitorUrl(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 1000 || /\s/.test(v)) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.hostname.length > 0 && !u.username && !u.password;
  } catch {
    return false;
  }
}


/** Bounded delivery retry (item 13): 3 attempts total, then dead-letter. */
export const EXTERNAL_MONITOR_MAX_ATTEMPTS = 3;
export const EXTERNAL_MONITOR_RETRY_BACKOFF_MS = [250, 1000] as const;
export type ExternalMonitorDeliveryState = 'delivered' | 'retry_pending' | 'dead_letter' | 'not_configured';
/** Only transient failures retry: network/unreachable, 408, 429 and 5xx. Other 4xx refusals dead-letter at once. */
export function externalMonitorRetryable(status: number | null, error: string | null): boolean {
  if (status === null) return error === 'unreachable';
  return status === 408 || status === 429 || status >= 500;
}
export function externalMonitorDeliveryState(
  ok: boolean, attempt: number, status: number | null, error: string | null,
): ExternalMonitorDeliveryState {
  if (ok) return 'delivered';
  return attempt < EXTERNAL_MONITOR_MAX_ATTEMPTS && externalMonitorRetryable(status, error)
    ? 'retry_pending' : 'dead_letter';
}
export function externalMonitorRetryDelayMs(attempt: number, retryAfterSeconds?: number): number {
  const backoff = EXTERNAL_MONITOR_RETRY_BACKOFF_MS[Math.min(Math.max(attempt - 1, 0), EXTERNAL_MONITOR_RETRY_BACKOFF_MS.length - 1)] ?? 1000;
  if (retryAfterSeconds === undefined || !Number.isFinite(retryAfterSeconds)) return backoff;
  // Honour the receiver's Retry-After, bounded so one destination cannot stall the cycle.
  return Math.min(60000, Math.max(backoff, Math.floor(retryAfterSeconds) * 1000));
}

export interface ExternalMonitorState {
  consecutive_failures: number;
  down_since: string | null;
  last_alert_at: string | null;
  escalation_count: number;
  next_escalation_at: string | null;
}

export type ExternalMonitorAction = 'none' | 'alert' | 'escalate' | 'recovery';

/**
 * One heartbeat outcome -> at most one external message. `ok` is the heartbeat
 * delivery AND the health words being non-down (the service folds both in).
 * Failure alerts fire once at the threshold, respect the cooldown, escalate on
 * the configured ladder up to the maximum, and recovery fires once.
 */
export function externalMonitorDecision(
  cfg: ExternalMonitorSettings,
  state: ExternalMonitorState,
  ok: boolean,
  now: Date,
): { action: ExternalMonitorAction; consecutive_failures: number } {
  if (!cfg.enabled) return { action: 'none', consecutive_failures: state.consecutive_failures };
  if (ok) {
    const wasDown = state.consecutive_failures >= cfg.failure_threshold || state.down_since !== null;
    return { action: wasDown && cfg.alert_on_recovery ? 'recovery' : 'none', consecutive_failures: 0 };
  }
  const failures = state.consecutive_failures + 1;
  if (failures < cfg.failure_threshold) return { action: 'none', consecutive_failures: failures };
  if (failures === cfg.failure_threshold) return { action: 'alert', consecutive_failures: failures };
  const lastAlert = state.last_alert_at ? Date.parse(state.last_alert_at) : NaN;
  // A dead-lettered alert never folds last_alert_at (SQL folds delivered only),
  // so the next cycle re-alerts instead of the failure going silent.
  if (!Number.isFinite(lastAlert)) return { action: 'alert', consecutive_failures: failures };
  if (Number.isFinite(lastAlert) && now.getTime() - lastAlert < cfg.alert_cooldown_minutes * 60000
      && state.escalation_count === 0) {
    return { action: 'none', consecutive_failures: failures };
  }
  const nextEsc = state.next_escalation_at ? Date.parse(state.next_escalation_at) : NaN;
  if (state.escalation_count < cfg.escalation_max_repeats
      && Number.isFinite(nextEsc) && now.getTime() >= nextEsc) {
    return { action: 'escalate', consecutive_failures: failures };
  }
  return { action: 'none', consecutive_failures: failures };
}

/** Status words only: no URL, no secret, no error text, no names, no paths. */
export function externalMonitorPayload(
  event: 'heartbeat' | 'alert' | 'escalate' | 'recovery' | 'test',
  checks: Record<string, string>,
  consecutiveFailures: number,
): { event: string; status: string; checks: Record<string, string>; consecutive_failures: number; at: string } {
  // Allow-list, not pattern-match: only named checks with status-word values
  // can leave. A URL, token, error text or any other string is dropped, so
  // the payload provably carries zero secrets.
  const allowedKeys = new Set(['database', 'storage', 'migrations', 'pdf', 'mail', 'integrity', 'jobs']);
  const allowedWords = new Set(['ok', 'failing', 'down', 'degraded', 'unknown', 'behind', 'broken', 'disabled']);
  const safe: Record<string, string> = {};
  for (const [k, v] of Object.entries(checks)) {
    if (allowedKeys.has(k) && allowedWords.has(v)) safe[k] = v;
  }
  return {
    event,
    status: event === 'alert' || event === 'escalate' ? 'down' : 'ok',
    checks: safe,
    consecutive_failures: Number.isFinite(consecutiveFailures) ? Math.max(0, Math.floor(consecutiveFailures)) : 0,
    at: new Date().toISOString(),
  };
}
