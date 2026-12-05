import { ApiError, api } from './client';
import { outcomeOfError, registerFieldSender, type Sender } from '@/lib/fieldSync';
import type { FieldAction } from '@/lib/fieldOutbox';

/** 0.15.1767: a register entry queued in Field mode (plain JSON kept on the device until it is sent). */
export interface FieldEntryPayload { registerKey: string; recordId?: string; baseVersion?: number; recordData: Record<string, unknown>; siteId?: string }
export const FIELD_ENTRY_KIND = 'register_entry';
export const entryPayloadOf = (a: Pick<FieldAction, 'payload'>): FieldEntryPayload | null => {
  const p = a.payload as Partial<FieldEntryPayload> | undefined;
  return p && p.registerKey && p.recordData ? { registerKey: p.registerKey, recordId: p.recordId, baseVersion: p.baseVersion, recordData: p.recordData, siteId: p.siteId } : null;
};
/**
 * Sends one queued entry through the normal register record endpoints (the server checks the rights again), with the action id as Idempotency-Key.
 * A change goes with the version it was read at; a record someone else changed meanwhile (412) needs attention with the server's words, nothing is overwritten.
 */
export const sendFieldEntry: Sender = async (a) => {
  const p = entryPayloadOf(a);
  if (!p) return { kind: 'skip', note: 'no entry' };
  try {
    if (p.recordId) await api.patch(`/registers/${p.registerKey}/records/${p.recordId}`, { version: p.baseVersion ?? 0, body: { data: p.recordData }, idempotencyKey: a.id });
    else await api.post(`/registers/${p.registerKey}/records`, { body: { ...(p.siteId ? { site_id: p.siteId } : {}), data: p.recordData }, idempotencyKey: a.id });
    return { kind: 'ok' };
  } catch (e) {
    if (e instanceof ApiError && e.status === 412) return { kind: 'refused', reason: 'record_changed', message: e.problem.detail ?? e.problem.title ?? '' };
    return outcomeOfError(e);
  }
};
/** Registers the sender of the entry kind with the Field outbox (called where the Field screen loads). */
export const registerFieldEntrySender = (): void => registerFieldSender(FIELD_ENTRY_KIND, sendFieldEntry);
