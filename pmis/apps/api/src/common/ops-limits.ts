/**
 * Operational limits (migration 0402, setting ops.limits): the numbers that used to sit in the code. `limit(key)` is synchronous and reads a process cache that
 * OpsLimitsService refreshes from the database (on start, every 30 seconds, and right after a save). Until the first refresh, and when the database cannot be read,
 * the default applies, which is the number the code used before. The same defaults are in ops_limits_catalogue() in SQL; a test compares them.
 */
export const OPS_LIMIT_DEFAULTS = {
  'users.return_claims_on_deactivation': 1,
  'session.idle_hours': 8,
  'session.absolute_hours': 12,
  // 9632 (card 16): 0 = unlimited concurrent sessions / a known device never expires (previous behaviour)
  'session.max_concurrent': 0,
  'session.trusted_device_days': 0,
  // 9632 (card 17): password policy, account lockout and invitation activation from Settings;
  // every default is the number the code used before (12/128, no character class required,
  // lock after 5 failures for 15 minutes, invitations on)
  'password.min_length': 12,
  'password.max_length': 128,
  'password.require_upper': 0,
  'password.require_lower': 0,
  'password.require_digit': 0,
  'password.require_symbol': 0,
  'login.lock_attempts': 5,
  'login.lock_minutes': 15,
  'invitations.enabled': 1,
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
  // 4005: the account lockout and the short sign-in windows (the sign-in functions read them in SQL; listed here so the defaults test covers them)
  'lockout.failures': 5,
  'lockout.minutes': 15,
  'lockout.known_ip_days': 90,
  'signin.pending_minutes': 5,
  'totp.enrol_minutes': 10,
  // 12310 (SEC27-04): account recovery channels, lifetimes, limits, delay, extra factor and permanent lockout.
  // Every default is the number the code used before (permanent lockout and the extra factor are off until an admin turns them on).
  'recovery.email_enabled': 1,
  'recovery.sms_enabled': 1,
  'recovery.admin_enabled': 1,
  'recovery.link_minutes': 30,
  'recovery.code_minutes': 10,
  'recovery.request_ip_limit': 10,
  'recovery.request_identifier_limit': 3,
  'recovery.request_window_minutes': 60,
  'recovery.confirm_ip_limit': 20,
  'recovery.code_attempts': 5,
  'recovery.delay_base_seconds': 2,
  'recovery.delay_max_seconds': 60,
  'recovery.require_extra_factor': 0,
  'recovery.notify_admin': 1,
  'lockout.permanent_failures': 0,
  'lockout.notify_admin': 1,
  'media.thumbnails_per_minute': 120,
  // 0913 (S-3): the per-person per-minute guard of the heavy routes; 0 = no limit
  'rate.export_per_minute': 10,
  'rate.import_per_minute': 10,
  'rate.search_per_minute': 60,
  // ARCH46-25: the general rate limit over every API route; OPS_LIMIT_FLOORS keeps 0 from removing it
  'rate.global_per_minute': 1200,
  'rate.global_ip_per_minute': 6000,
  // ARCH46-24: upload/AI memory exhaustion. Parser ceilings that used to sit in
  // app.factory as literals, plus an in-flight heavy-payload budget enforced
  // before any body is read; OPS_LIMIT_FLOORS keeps 0 from removing a cap.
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

/**
 * Volume limits (architecture item 20): counts of rows/sites/entries/registers
 * an admin may raise without a code ceiling or remove entirely by setting 0
 * (= no limit) in Settings > Security > Limits. Migration 99993 makes the
 * catalogue min 0 / max 1e9 / removable for exactly these keys; every other
 * limit (sessions, step-up, sign-in, rates) keeps its safety range.
 */
export const VOLUME_LIMIT_KEYS = [
  'assignments.max_rows',
  'import.max_rows',
  'master_import.max_rows',
  'register_import.max_rows',
  'prefill.max_rows',
  'prefill.max_sites',
  'export.max_rows',
  'idempotency.max_entries',
  'registers.custom_max',
] as const satisfies readonly OpsLimitKey[];

/** What a removed (0) volume limit reads as in code: effectively unbounded,
 * capped at the PostgreSQL integer maximum so SQL ::int casts never overflow. */
export const UNLIMITED_LIMIT = 2_147_483_647;

export function isVolumeLimitKey(key: string): boolean {
  return (VOLUME_LIMIT_KEYS as readonly string[]).includes(key);
}

let current: Partial<Record<OpsLimitKey, number>> = {};

/** Defaults are the shipped numbers; import.max_rows is governed by the ops.limits registry value alone (no environment override). */
function defaultFor(key: OpsLimitKey): number {
  return OPS_LIMIT_DEFAULTS[key];
}

/**
 * Security floors: a stored 0 (or an invalid value) never removes these
 * caps. One settings write must not uncap memory allocation, request rate
 * or credential guessing; 0 falls back to the shipped default. A positive
 * value is always respected, tighter or looser than the default: an admin
 * may tighten a cap below the shipped number. Keys whose 0 is a documented
 * feature switch (session concurrency, invitations, password character
 * classes) are deliberately absent. password.min_length is the one true
 * floor: a positive value under 8 is raised to 8.
 */
const OPS_LIMIT_FLOORS: Partial<Record<OpsLimitKey, number>> = {
  'password.min_length': 8,
  'login.lock_attempts': 1,
  'login.lock_minutes': 1,
  'login.ip_attempts': 1,
  'login.identifier_attempts': 1,
  'rate.export_per_minute': OPS_LIMIT_DEFAULTS['rate.export_per_minute'],
  'rate.import_per_minute': OPS_LIMIT_DEFAULTS['rate.import_per_minute'],
  'rate.search_per_minute': OPS_LIMIT_DEFAULTS['rate.search_per_minute'],
  'rate.global_per_minute': OPS_LIMIT_DEFAULTS['rate.global_per_minute'],
  'rate.global_ip_per_minute': OPS_LIMIT_DEFAULTS['rate.global_ip_per_minute'],
  'upload.json_max_kb': OPS_LIMIT_DEFAULTS['upload.json_max_kb'],
  'upload.ai_doc_json_max_mb': OPS_LIMIT_DEFAULTS['upload.ai_doc_json_max_mb'],
  'upload.ai_visual_json_max_mb': OPS_LIMIT_DEFAULTS['upload.ai_visual_json_max_mb'],
  'upload.inbound_file_max_mb': OPS_LIMIT_DEFAULTS['upload.inbound_file_max_mb'],
  'upload.heavy_threshold_kb': OPS_LIMIT_DEFAULTS['upload.heavy_threshold_kb'],
  'upload.heavy_max_concurrent': OPS_LIMIT_DEFAULTS['upload.heavy_max_concurrent'],
  'upload.heavy_memory_budget_mb': OPS_LIMIT_DEFAULTS['upload.heavy_memory_budget_mb'],
};

export function limit(key: OpsLimitKey): number {
  const value = current[key] ?? defaultFor(key);
  const floor = OPS_LIMIT_FLOORS[key];
  if (floor === undefined) return value;
  if (!Number.isFinite(value) || value <= 0) return floor;
  return key === 'password.min_length' ? Math.max(value, floor) : value;
/** The stored value exactly as set (0 = removed, for volume keys). */
export function rawLimit(key: OpsLimitKey): number {
  return current[key] ?? defaultFor(key);
}

/** Replaces the cache with the values the database returned (`explicit` only: a key that was never set keeps the code default). */
export function limit(key: OpsLimitKey): number {
  const v = rawLimit(key);
  return v === 0 && isVolumeLimitKey(key) ? UNLIMITED_LIMIT : v;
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

/** Parser ceiling in bytes for a settings value. A stored 0 (or a
 * negative/NaN value) never removes the ceiling: the shipped default for
 * that parser is the floor, so one settings write cannot uncap allocation. */
export function parserLimitBytes(value: number, unitBytes: number, floorValue: number): number {
  const effective = Number.isFinite(value) && value > 0 ? value : floorValue;
  return effective * unitBytes;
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

export const heavyPayloadBudget = new HeavyPayloadBudget(() => ({
  // limit() already applies OPS_LIMIT_FLOORS: neither cap can be stored away.
  maxConcurrent: limit('upload.heavy_max_concurrent'),
  budgetBytes: limit('upload.heavy_memory_budget_mb') * 1024 * 1024,
}));

 * ARCH46-24: how many bytes a request must reserve before its body is read, or
 * null when it is not heavy. A declared Content-Length over the threshold
 * reserves itself; an undeclared (chunked) heavy content type reserves the
 * route ceiling the caller passes, so chunking cannot walk around the budget.
export function heavyReservationBytes(
  contentLength: string | undefined,
  contentType: string | undefined,
  undeclaredCeilingBytes: number,
): number | null {
  const threshold = limit('upload.heavy_threshold_kb') * 1024;
  const declared = contentLength === undefined ? Number.NaN : Number(contentLength);
  if (Number.isFinite(declared) && declared >= 0) {
    return declared > threshold ? declared : null;
  const type = (contentType ?? '').toLowerCase();
  const heavyType = type.startsWith('multipart/form-data') || type.startsWith('application/octet-stream');
  return heavyType ? Math.max(undeclaredCeilingBytes, threshold + 1) : null;

/** The account-recovery and permanent-lockout numbers (migration 12310, SEC27-04). Switches are 1 = on, 0 = off. */
export function recoveryLimits(): {
  emailEnabled: boolean; smsEnabled: boolean; adminEnabled: boolean;
  linkMinutes: number; codeMinutes: number;
  requestPerIp: number; requestPerIdentifier: number; requestWindowMinutes: number; confirmPerIp: number;
  codeAttempts: number; delayBaseSeconds: number; delayMaxSeconds: number;
  requireExtraFactor: boolean; notifyAdmin: boolean;
  permanentFailures: number; lockNotifyAdmin: boolean;
} {
  const base = limit('recovery.delay_base_seconds');
  return {
    emailEnabled: limit('recovery.email_enabled') === 1,
    smsEnabled: limit('recovery.sms_enabled') === 1,
    adminEnabled: limit('recovery.admin_enabled') === 1,
    linkMinutes: limit('recovery.link_minutes'),
    codeMinutes: limit('recovery.code_minutes'),
    requestPerIp: limit('recovery.request_ip_limit'),
    requestPerIdentifier: limit('recovery.request_identifier_limit'),
    requestWindowMinutes: limit('recovery.request_window_minutes'),
    confirmPerIp: limit('recovery.confirm_ip_limit'),
    codeAttempts: limit('recovery.code_attempts'),
    delayBaseSeconds: base,
    delayMaxSeconds: Math.max(limit('recovery.delay_max_seconds'), base),
    requireExtraFactor: limit('recovery.require_extra_factor') === 1,
    notifyAdmin: limit('recovery.notify_admin') === 1,
    permanentFailures: limit('lockout.permanent_failures'),
    lockNotifyAdmin: limit('lockout.notify_admin') === 1,
  };
