/**
 * Operational limits (migration 0402, setting ops.limits): the numbers that used to sit in the code. `limit(key)` is synchronous and reads a process cache that
 * OpsLimitsService refreshes from the database (on start, every 30 seconds, and right after a save). Until the first refresh, and when the database cannot be read,
 * the default applies, which is the number the code used before. The same defaults are in ops_limits_catalogue() in SQL; a test compares them.
 */
import { readEnvWithFallback } from './env-fallback';

export const OPS_LIMIT_DEFAULTS = {
  'users.return_claims_on_deactivation': 1,
  'session.idle_hours': 8,
  // 4007: password reset and self-service attempt caps
  'reset.request_per_ip': 10,
  'reset.request_per_identifier': 3,
  'reset.confirm_per_ip': 20,
  'reset.window_minutes': 60,
  'self.password_change_per_minute': 10,
  'self.email_change_per_minute': 5,
  'self.phone_change_per_minute': 5,
  'self.email_verify_resend_per_minute': 3,
  'self.email_verify_per_minute': 10,
  'self.two_factor_per_minute': 10,
  // 4017: reset link/cooldown, outbound claim/retry and backup alert windows (read in SQL through ops_limit())
  'reset.link_minutes': 30,
  'reset.cooldown_minutes': 2,
  'outbound.lease_minutes': 2,
  'outbound.retry_first_minutes': 1,
  'outbound.retry_later_minutes': 5,
  'backup.alert_hours': 24,
  'session.absolute_hours': 12,
  'stepup.seconds': 300,
  'assignments.max_rows': 2000,
  'import.max_rows': 2000,
  'master_import.max_rows': 5000,
  'register_import.max_rows': 5000,
  'prefill.max_rows': 5000,
  'prefill.max_sites': 5000,
  'export.max_rows': 100_000,
  'idempotency.max_entries': 5000,
  'idempotency.retention_hours': 24,
  'login.ip_attempts': 10,
  'login.ip_window_seconds': 900,
  'login.ip_base_seconds': 2,
  'login.ip_max_seconds': 60,
  'login.identifier_attempts': 5,
  'media.thumbnails_per_minute': 120,
  // 0913 (S-3): the per-person per-minute guard of the heavy routes; 0 = no limit
  'rate.export_per_minute': 10,
  'rate.import_per_minute': 10,
  'rate.search_per_minute': 60,
  // ARCH46-25: the general rate limit over every API route; 0 = no limit (removed by an admin)
  'rate.global_per_minute': 1200,
  'rate.global_ip_per_minute': 6000,
  // ARCH46-24: upload/AI memory exhaustion. Parser ceilings that used to sit in
  // app.factory as literals, plus an in-flight heavy-payload budget enforced
  // before any body is read; 0 removes a ceiling/budget (admin choice).
  'upload.json_max_kb': 100,
  'upload.ai_doc_json_max_mb': 15,
  'upload.ai_visual_json_max_mb': 56,
  'upload.inbound_file_max_mb': 8,
  'upload.heavy_threshold_kb': 1024,
  'upload.heavy_max_concurrent': 8,
  'upload.heavy_memory_budget_mb': 256,
  'registers.custom_max': 20,
  // 1636 (Settings deep review item 12A): the failed-jobs lookback of the admin alerts strip
  'jobs.alert_lookback_hours': 24,
} as const;

export type OpsLimitKey = keyof typeof OPS_LIMIT_DEFAULTS;

let current: Partial<Record<OpsLimitKey, number>> = {};

/** The installer and tests may still set SHAM_IMPORT_MAX_ROWS; it is the default for import.max_rows until an admin saves a value. */
function defaultFor(key: OpsLimitKey): number {
  if (key === 'import.max_rows') {
    const raw = readEnvWithFallback('SHAM_IMPORT_MAX_ROWS', 'PMIS_IMPORT_MAX_ROWS');
    const v = raw === undefined ? Number.NaN : Number(raw);
    if (Number.isFinite(v) && v > 0) return Math.floor(v);
  }
  return OPS_LIMIT_DEFAULTS[key];
}

export function limit(key: OpsLimitKey): number {
  return current[key] ?? defaultFor(key);
}

/** Replaces the cache with the values the database returned (`explicit` only: a key that was never set keeps the code default, so the environment override still applies). */
export function applyLimits(values: Record<string, unknown>, explicit: string[]): void {
  const next: Partial<Record<OpsLimitKey, number>> = {};
  for (const k of explicit) {
    const v = values[k];
    if ((k as OpsLimitKey) in OPS_LIMIT_DEFAULTS && typeof v === 'number' && Number.isFinite(v)) next[k as OpsLimitKey] = v;
  }
  current = next;
}

export function resetLimits(): void {
  current = {};
}

/** ARCH46-25: the general rate-limit windows for one request (per signed-in user and per
 * address), read from Settings > Security > Limits. A limit of 0 removes that window, so an
 * admin can raise or remove either limit without code; the durable counters live in
 * rate_limit_events through RateLimiter, shared by every API process. */
export function globalRatePlan(userId: string | null, ip: string | null): { key: string; limit: number }[] {
  const plan: { key: string; limit: number }[] = [];
  const perUser = limit('rate.global_per_minute');
  if (userId && perUser > 0) plan.push({ key: `global:user:${userId}`, limit: perUser });
  const perIp = limit('rate.global_ip_per_minute');
  if (ip && perIp > 0) plan.push({ key: `global:ip:${ip}`, limit: perIp });
  return plan;
}

/** The sign-in rate-limit numbers (migration 0563). The longest wait is never shorter than the first wait, whatever is stored. */
export function loginLimits(): { perIp: number; windowMs: number; baseSeconds: number; maxSeconds: number; perIdentifier: number } {
  const base = limit('login.ip_base_seconds');
  return { perIp: limit('login.ip_attempts'), windowMs: limit('login.ip_window_seconds') * 1000, baseSeconds: base, maxSeconds: Math.max(limit('login.ip_max_seconds'), base), perIdentifier: limit('login.identifier_attempts') };
}

/** ARCH46-24: parser ceiling in bytes for a settings value; 0 removes the ceiling. */
export function parserLimitBytes(value: number, unitBytes: number): number {
  return value > 0 ? value * unitBytes : Number.MAX_SAFE_INTEGER;
}

/**
 * ARCH46-24: in-flight heavy-payload budget. Uploads and AI image JSON are read
 * into memory by their parsers (multer memoryStorage, base64 JSON), so the total
 * declared bytes in flight and the number of heavy requests at once are capped
 * BEFORE the body is read: a refusal costs no allocation and writes nothing.
 * Settings > Security > Limits; 0 removes either cap. One process-wide instance
 * (heavyPayloadBudget) is wired in app.factory; the class is pure for tests.
 */
export class HeavyPayloadBudget {
  private inFlight = 0;
  private reservedBytes = 0;

  constructor(private readonly caps: () => { maxConcurrent: number; budgetBytes: number }) {}

  /** Reserve `bytes`; returns an idempotent release, or null when over a cap. */
  tryAcquire(bytes: number): (() => void) | null {
    const { maxConcurrent, budgetBytes } = this.caps();
    const want = Math.max(0, Math.floor(bytes));
    if (maxConcurrent > 0 && this.inFlight >= maxConcurrent) return null;
    if (budgetBytes > 0 && this.reservedBytes + want > budgetBytes) return null;
    this.inFlight += 1;
    this.reservedBytes += want;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.inFlight -= 1;
      this.reservedBytes -= want;
    };
  }

  snapshot(): { inFlight: number; reservedBytes: number } {
    return { inFlight: this.inFlight, reservedBytes: this.reservedBytes };
  }
}

export const heavyPayloadBudget = new HeavyPayloadBudget(() => ({
  maxConcurrent: limit('upload.heavy_max_concurrent'),
  budgetBytes: limit('upload.heavy_memory_budget_mb') * 1024 * 1024,
}));

/**
 * ARCH46-24: how many bytes a request must reserve before its body is read, or
 * null when it is not heavy. A declared Content-Length over the threshold
 * reserves itself; an undeclared (chunked) heavy content type reserves the
 * route ceiling the caller passes, so chunking cannot walk around the budget.
 */
export function heavyReservationBytes(
  contentLength: string | undefined,
  contentType: string | undefined,
  undeclaredCeilingBytes: number,
): number | null {
  const threshold = limit('upload.heavy_threshold_kb') * 1024;
  const declared = contentLength === undefined ? Number.NaN : Number(contentLength);
  if (Number.isFinite(declared) && declared >= 0) {
    return declared > threshold ? declared : null;
  }
  const type = (contentType ?? '').toLowerCase();
  const heavyType = type.startsWith('multipart/form-data') || type.startsWith('application/octet-stream');
  return heavyType ? Math.max(undeclaredCeilingBytes, threshold + 1) : null;
}
