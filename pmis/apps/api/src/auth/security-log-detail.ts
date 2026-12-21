/**
 * SEC27 (7): the security/audit log detail is sanitised at the one writer, so no caller can ever
 * persist a secret into the log by passing it in a detail object. Secret-shaped keys are dropped at
 * any depth, long strings are cut, and the whole detail is bounded in keys, depth, and array size.
 * The event, outcome, masked identifier, and request context are written by SecurityLogService as
 * before; this only cleans the free-form detail.
 */
const SECRET_KEY = /(pass(word)?|secret|token|authorization|cookie|otp|totp|recovery[_-]?code|api[_-]?key|private|credential|session[_-]?id|identifier|email|phone)/i;
const MAX_KEYS = 32;
const MAX_DEPTH = 4;
const MAX_STRING = 256;
const MAX_ARRAY = 16;

function clean(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (Array.isArray(value)) {
    if (depth >= MAX_DEPTH) return '[truncated]';
    return value.slice(0, MAX_ARRAY).map((v) => clean(v, depth + 1));
  }
  if (typeof value === 'object') {
    if (depth >= MAX_DEPTH) return '[truncated]';
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, MAX_KEYS)) {
      if (SECRET_KEY.test(k)) continue;
      out[k] = clean(v, depth + 1);
    }
    return out;
  }
  return undefined;
}

/** The detail as it may be stored: secret keys removed, sizes bounded. Null stays null. */
export function sanitizeSecurityDetail(detail: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!detail) return null;
  const cleaned = clean(detail, 0);
  return cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? (cleaned as Record<string, unknown>) : null;
}
