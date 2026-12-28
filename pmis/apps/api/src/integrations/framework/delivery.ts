/**
 * Delivery reliability primitives (package 1): ONE retry / backoff /
 * dead-letter policy and ONE outbox (automation_event_outbox) for every
 * connector. Each connector package adopts these instead of building a
 * parallel queue, table or retry loop. Pure functions: the database
 * door intfw_delivery_enqueue (999995) is the only writer, and it writes
 * automation_event_outbox + the intfw_events delivery log; the outbox
 * drain applies the retry policy carried on each row (999995).
 */

export interface RetryPolicy {
  /** Total attempts including the first (1 = no retry). */
  max_attempts: number;
  /** Backoff ladder in minutes; the last step repeats. */
  backoff_minutes: number[];
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = { max_attempts: 5, backoff_minutes: [1, 5, 15, 60] };

/** Normalise an admin-entered policy from Settings (never from the environment). */
export function retryPolicyOf(config: Record<string, unknown> | null | undefined): RetryPolicy {
  const raw = (config?.retry && typeof config.retry === 'object')
    ? config.retry as Record<string, unknown> : {};
  const max = typeof raw.max_attempts === 'number' && Number.isFinite(raw.max_attempts)
    ? Math.min(20, Math.max(1, Math.trunc(raw.max_attempts))) : DEFAULT_RETRY_POLICY.max_attempts;
  const ladder = Array.isArray(raw.backoff_minutes)
    ? raw.backoff_minutes.filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0)
      .map((n) => Math.min(1440, Math.max(1, Math.trunc(n)))).slice(0, 10)
    : [];
  return { max_attempts: max, backoff_minutes: ladder.length ? ladder : [...DEFAULT_RETRY_POLICY.backoff_minutes] };
}

/** Secret redaction for delivery subjects: any key naming a secret,
 * token, password, credential, authorization, cookie, PIN or private key
 * is replaced recursively (objects and arrays) before the subject reaches
 * the outbox, the delivery log or any surface. Values are never echoed. */
const SECRET_KEY = /(secret|token|password|passwd|credential|authorization|cookie|private[_-]?key|api[_-]?key|access[_-]?key|pin$|_pin$|bearer)/i;
export function redactDeliverySubject(value: unknown, depth = 0): unknown {
  if (depth > 12) return '[redacted:depth]';
  if (Array.isArray(value)) return value.map((v) => redactDeliverySubject(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEY.test(k) ? '[redacted]' : redactDeliverySubject(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && /^(Bearer\s+|ghp_|github_pat_|sk-|xox[bap]-)/.test(value)) return '[redacted]';
  return value;
}

/** automation_emit_dispatch event code: [a-z][a-z0-9_]{1,60}. */
export function dispatchEventCode(event: string): string {
  const normalized = event.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const code = /^[a-z]/.test(normalized) ? normalized : `connector_${normalized}`;
  return (code.length >= 2 ? code : 'connector_event').slice(0, 61).replace(/_+$/g, '') || 'connector_event';
}

export interface OutboxEvent {
  /** The one outbox table; never a parallel connector queue. */
  table: 'automation_event_outbox';
  source: string;
  event: string;
  subject: Record<string, unknown>;
  subject_key: string;
  dedupe_key: string;
  status: 'pending';
}

/** Build the one outbox row shape; dedupe_key makes replays idempotent. */
export function outboxEvent(
  connectionKey: string, event: string,
  subject: Record<string, unknown>, dedupeKey: string,
): OutboxEvent {
  return {
    table: 'automation_event_outbox',
    source: 'connector',
    event: dispatchEventCode(event),
    subject: { ...(redactDeliverySubject(subject) as Record<string, unknown>), connection_key: connectionKey, original_event: event },
    subject_key: `connector:${connectionKey}`,
    dedupe_key: dedupeKey,
    status: 'pending',
  };
}

