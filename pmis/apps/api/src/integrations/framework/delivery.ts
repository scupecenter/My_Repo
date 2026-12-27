/**
 * Delivery reliability primitives (package 1): ONE retry / backoff /
 * dead-letter policy, ONE outbox (automation_event_outbox) and ONE
 * delivery-log shape for every connector. Each connector package adopts
 * these instead of building a parallel queue, table or retry loop.
 * Pure functions: the database door intfw_delivery_enqueue (12732) is
 * the only writer, and it writes automation_event_outbox + intfw_events.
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

/** Delay before the next attempt (attempt is 1-based, the attempt that just failed). */
export function retryDelayMinutes(policy: RetryPolicy, attempt: number): number {
  const ladder = policy.backoff_minutes.length ? policy.backoff_minutes : DEFAULT_RETRY_POLICY.backoff_minutes;
  const idx = Math.min(Math.max(attempt, 1) - 1, ladder.length - 1);
  return ladder[idx]!;
}

export type DeliveryAction = 'delivered' | 'retry' | 'dead_letter';

export interface DeliveryDecision {
  action: DeliveryAction;
  /** Minutes to wait before the next attempt; 0 unless action is retry. */
  delay_minutes: number;
  detail: string;
}

/**
 * Classify one delivery attempt. 2xx delivered; 429 and 5xx and network
 * failures (http null) retry with backoff until max_attempts, then
 * dead-letter; other 4xx are permanent and dead-letter at once so a bad
 * request never loops. Dead-letter rows stay visible and replayable.
 */
export function deliveryDecision(
  policy: RetryPolicy, attempt: number, http: number | null,
): DeliveryDecision {
  if (http !== null && http >= 200 && http < 300) {
    return { action: 'delivered', delay_minutes: 0, detail: `Delivered (HTTP ${http}).` };
  }
  const retryable = http === null || http === 429 || http >= 500;
  if (!retryable) {
    return { action: 'dead_letter', delay_minutes: 0,
      detail: `Permanent provider refusal (HTTP ${http}); moved to dead-letter for review and replay.` };
  }
  if (attempt >= policy.max_attempts) {
    return { action: 'dead_letter', delay_minutes: 0,
      detail: `Failed ${attempt} attempt(s); moved to dead-letter for review and replay.` };
  }
  const delay = retryDelayMinutes(policy, attempt);
  return { action: 'retry', delay_minutes: delay,
    detail: `Attempt ${attempt} failed${http ? ` (HTTP ${http})` : ''}; retrying in ${delay} minute(s).` };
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
    source: `connector:${connectionKey}`,
    event,
    subject: { connection_key: connectionKey, ...subject },
    subject_key: `connector:${connectionKey}`,
    dedupe_key: dedupeKey,
    status: 'pending',
  };
}

export interface DeliveryLogEntry {
  connection_key: string;
  event_type: string;
  status: 'ok' | 'failed' | 'recorded';
  detail: Record<string, unknown>;
}

/** The one delivery-log shape (intfw_events rows; never secret material). */
export function deliveryLogEntry(
  connectionKey: string, eventType: string,
  decision: DeliveryDecision, extra: Record<string, unknown> = {},
): DeliveryLogEntry {
  return {
    connection_key: connectionKey,
    event_type: eventType,
    status: decision.action === 'delivered' ? 'ok' : 'failed',
    detail: { action: decision.action, delay_minutes: decision.delay_minutes,
      detail: decision.detail, ...extra },
  };
}
