import { createHash } from 'node:crypto';
import {
  outboxDedupeKey,
  type MobileCompanionEvent,
} from './mobile-role-companion.rules';

/**
 * Actual emission of the companion events (item 115) through the one
 * existing Outbox intake: automation_emit_event into
 * automation_event_outbox (4297/4298), whose dedupe_key is UNIQUE, whose
 * drain owns retry/backoff/DLQ, and whose automation.orchestration
 * switches (master + event_intake + outbox) are OFF until an admin
 * activates them. No mobile-specific cron, queue or dedupe store.
 *
 * The intake validates source/event as underscore codes, so the dotted
 * contract name (mobile.offline.applied) travels in the subject as
 * event_name and in the dedupe key, while the event code is its
 * underscore form (mobile_offline_applied). The subject carries
 * identifiers only: event_name plus *_id strings, never record data,
 * payloads, titles or tokens.
 */

export const MOBILE_OUTBOX_SOURCE = 'connect_mobile';

export interface MobileOutboxEmission {
  source: string;
  /** Underscore event code the intake accepts, e.g. mobile_offline_applied. */
  event: string;
  /** Dotted contract name, e.g. mobile.offline.applied. */
  eventName: MobileCompanionEvent;
  subject: Record<string, string>;
  dedupeKey: string;
}

const MAX_ID = 128;
/** The intake refuses a dedupe key longer than 200 chars. */
const MAX_DEDUPE = 200;

function idString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim().slice(0, MAX_ID)
    : null;
}

export function buildMobileOutboxEmission(
  eventName: MobileCompanionEvent,
  recordId: string,
  idempotencyKey: string,
  ids: Record<string, unknown> = {},
): MobileOutboxEmission {
  const record = idString(recordId) ?? 'unknown';
  const subject: Record<string, string> = {
    event_name: eventName,
    record_id: record,
    subject_id: record,
  };
  for (const [key, value] of Object.entries(ids)) {
    if (!key.endsWith('_id')) continue;
    const id = idString(value);
    if (id) subject[key] = id;
  }
  let dedupeKey = outboxDedupeKey(eventName, record, idempotencyKey);
  if (dedupeKey.length > MAX_DEDUPE) {
    // Same occurrence, bounded key: a deterministic hash of the full
    // contract key, so re-emission still dedupes to the one outbox row.
    dedupeKey = `${eventName}:${createHash('sha256').update(dedupeKey).digest('hex')}`;
  }
  return {
    source: MOBILE_OUTBOX_SOURCE,
    event: eventName.replaceAll('.', '_'),
    eventName,
    subject,
    dedupeKey,
  };
}

/**
 * Which companion event one answered offline sync action emits. A done
 * approval decision is approval.decided; any other done action is
 * offline.applied; an action the ledger answers with attention
 * (conflict, online-only approval, unknown kind) is offline.conflict.
 * Replays emit again on purpose: the outbox dedupe key, not the
 * caller, is what makes the second emission create nothing.
 */
export function mobileSyncOutboxEvent(
  kind: string,
  state: unknown,
): MobileCompanionEvent | null {
  if (state === 'done') {
    return kind === 'approval_decide'
      ? 'mobile.approval.decided'
      : 'mobile.offline.applied';
  }
  if (state === 'attention') return 'mobile.offline.conflict';
  return null;
}

/** The record an offline action names, identifiers only, else the action itself. */
export function mobileSyncRecordId(action: {
  id: string;
  group_id?: string;
  payload?: Record<string, unknown>;
}): string {
  const payload = action.payload ?? {};
  return (
    idString(payload.record_id) ??
    idString(payload.notification_id) ??
    idString(payload.device_id) ??
    idString(action.group_id) ??
    action.id
  );
}

/**
 * Emit one event through the caller's runner (the request transaction
 * for a door, the signed job transaction for the push sender).
 * Best-effort by contract: while the orchestration switches are off
 * the intake answers status 'off' and queues nothing, and an intake
 * failure never fails the mobile door that already did its work; the
 * door's own ledger/audit row remains the record either way.
 */
export async function emitMobileOutbox(
  run: (emission: MobileOutboxEmission) => Promise<unknown>,
  eventName: MobileCompanionEvent,
  recordId: string,
  idempotencyKey: string,
  ids: Record<string, unknown> = {},
): Promise<unknown> {
  try {
    return await run(
      buildMobileOutboxEmission(eventName, recordId, idempotencyKey, ids),
    );
  } catch {
    return null;
  }
}
