/**
 * S-6 (security review): the one place that strips secrets before anything is logged.
 * Log call sites pass external-shaped data through redact()/redactString() so a future
 * change cannot put a password, token or one-time code into the service journal.
 */

export const REDACTED = '[redacted]';

/** Keys whose value never belongs in a log line (case-insensitive). */
const SENSITIVE_KEY = /^(password|old_?password|new_?password|current_?password|passphrase|secret|client_?secret|token|access_?token|refresh_?token|id_?token|api_?key|apikey|authorization|cookie|set_?cookie|otp|totp|mfa_?code|code|recovery_?code|session_?id|csrf|private_?key)$/i;
/** 99985: any key that merely contains a secret word is sensitive too (smtp_password, bounce_secret, signing_key...). */
const SENSITIVE_KEY_PART = /(password|passphrase|secret|token|api_?key|apikey|authorization|cookie|private_?key|credential|signing_?key|session_?id)/i;
export const isSensitiveKey = (key: string): boolean => SENSITIVE_KEY.test(key) || SENSITIVE_KEY_PART.test(key);

/** Deep-copies a value with every sensitive key masked. Objects, arrays and null are handled; anything else is returned as is. */
export function redact<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => redact(v)) as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = isSensitiveKey(k) ? REDACTED : redact(v);
    return out as T;
  }
  return value;
}

const CALENDAR_FEED_SECRET = /(\/calendar-feed\/)[^/\s'"]+/g;
/** 999686: share-link tokens travel in the path too (/dashboard/shared/<token>, /public/share/<token>). */
const SHARE_LINK_SECRET = /(\/(?:dashboard\/shared|public\/share)\/)[^/?#\s"']+/g;

/**
 * A request path as it may appear in a log line or a problem body: the query string is dropped (reset
 * links and tokens travel there) and the calendar-feed secret segment is masked. The feed link carries
 * its secret in the path itself (/me/calendar-feed/<secret>.ics), so stripping the query alone would
 * still write the secret into the access log on every read, successful or not.
 */
export function redactPathForLog(originalUrl: string | undefined): string {
  const path = (originalUrl ?? '').split('?')[0] ?? '';
  return path.replace(CALENDAR_FEED_SECRET, `$1${REDACTED}`).replace(SHARE_LINK_SECRET, `$1${REDACTED}`);
}

const KEY = "[A-Za-z_]*(?:password|secret|token|api_?key|apikey|authorization|cookie|otp|totp|code|private_?key)[A-Za-z_]*";
const KV_QUOTED = new RegExp(`("?${KEY}"?\\s*[:=]\\s*")([^"]*)(")`, 'gi');
const KV_BARE = new RegExp(`(\\b${KEY}"?\\s*[:=]\\s*)([^\\s,;&"]+)`, 'gi');

/** Masks sensitive key/value pairs inside a free-text line (for example an exception message that quotes input). */
export function redactString(line: string): string {
  return line
    .replace(CALENDAR_FEED_SECRET, `$1${REDACTED}`)
    .replace(SHARE_LINK_SECRET, `$1${REDACTED}`)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, REDACTED)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, `Bearer ${REDACTED}`)
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, REDACTED)
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, REDACTED)
    .replace(/\b([a-z][a-z0-9+.-]{0,31}:\/\/[^\s/:@]+:)[^\s/@]+(@)/gi, `$1${REDACTED}$2`)
    .replace(KV_QUOTED, (_m, pre, _v, post) => `${pre}${REDACTED}${post}`)
    .replace(KV_BARE, (_m, pre) => `${pre}${REDACTED}`);
}

