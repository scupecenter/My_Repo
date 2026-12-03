import { api, ApiError } from '@/api/client';
import { registerFieldSender, type Sender } from '@/lib/fieldSync';
import type { FieldAction } from '@/lib/fieldOutbox';
import type { RegisterDefinition, RegisterField } from '@/api/types';

/** Field types a person can fill without a connection: nothing that needs a live list of people, parties or files. */
const OFFLINE_TYPES = new Set(['text', 'number', 'date', 'yes_no', 'list']);

/** A field is offered offline when it is writable, of a simple type, and (for a list) its options came with the definition. */
export const offlineField = (f: RegisterField): boolean => !f.read_only && !f.locked && OFFLINE_TYPES.has(f.type) && (f.type !== 'list' || (f.options?.length ?? 0) > 0);

/** The fields shown for offline entry. */
export const entryFields = (def: RegisterDefinition): RegisterField[] => def.fields.filter(offlineField);

/** A register can be filled offline only when every required writable field is one we can show (else the server would refuse every entry). */
export const entrySupported = (def: RegisterDefinition): boolean => !def.fields.some((f) => f.required && !f.read_only && !offlineField(f));

/** The codes of required fields still empty, and of numbers that are not numbers. */
export function entryProblems(def: RegisterDefinition, data: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const f of entryFields(def)) {
    const v = data[f.code];
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
    if (empty && f.required) out.push(f.code);
    else if (!empty && f.type === 'number' && (typeof v !== 'number' || !Number.isFinite(v))) out.push(f.code);
  }
  return out;
}

/** The body of a queued register entry (plain JSON, kept on the device until it is sent): a new record (no recordId) or a change of one (recordId and the version it was read at). */
export interface FieldEntryPayload { siteId: string; registerKey: string; recordId?: string; baseVersion?: number; data: Record<string, unknown> }
export const FIELD_ENTRY_KIND = 'register_entry';
export const entryPayloadOf = (a: Pick<FieldAction, 'payload'>): FieldEntryPayload | null => {
  const p = a.payload as Partial<FieldEntryPayload> | undefined;
  return p && p.registerKey && p.data ? { siteId: p.siteId ?? '', registerKey: p.registerKey, recordId: p.recordId, baseVersion: p.baseVersion, data: p.data } : null;
};
/** Sends one queued entry through the normal register record endpoints (they check the rights again); the action id is the Idempotency-Key. A 412 (the record changed since it was read) needs attention as record_changed; other errors go to the shared mapping of the outbox. */
export const sendFieldEntry: Sender = async (a) => {
  const p = entryPayloadOf(a);
  if (!p) return { kind: 'skip', note: 'no entry' };
  try {
    if (p.recordId) await api.patch(`/registers/${p.registerKey}/records/${p.recordId}`, { version: p.baseVersion ?? 0, body: { data: p.data }, idempotencyKey: a.id });
    else await api.post(`/registers/${p.registerKey}/records`, { body: { ...(p.siteId ? { site_id: p.siteId } : {}), data: p.data }, idempotencyKey: a.id });
  } catch (e) {
    // a change made on a record that someone else changed since it was read: the person sees it and decides, nothing is overwritten
    if (e instanceof ApiError && e.status === 412) return { kind: 'refused', reason: 'record_changed', message: e.problem.detail ?? e.problem.title ?? '' };
    throw e;
  }
  return { kind: 'ok' };
};
/** Registers the sender of the register entry kind with the Field outbox (called where the Field screen loads). */
export const registerFieldEntrySender = (): void => registerFieldSender(FIELD_ENTRY_KIND, sendFieldEntry);
