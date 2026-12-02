import { api } from '@/api/client';
import type { FieldAction } from './fieldOutbox';
import { registerFieldSender, type SendOutcome } from './fieldSync';

/**
 * The fix submission of a snag, shared by the queued `snag_submit` kind and the queue kind `snag_status` (item 5, kind 4), which adds an
 * optional note: the person's status word to the reviewer, recorded in the audit row of the transition. A thrown ApiError is mapped by the caller.
 * The state is re-read at send time: a fix already in review or closed is done without a write; a cancelled snag needs attention; a snag whose
 * photos are still missing needs attention; the server checks the rights again.
 */
export async function sendSnagSubmit(a: FieldAction, note?: string): Promise<SendOutcome> {
  const snag = await api.get<{ state: string; version: number }>(`/snags/${a.snagId ?? a.groupId}`);
  if (snag.state === 'in_review' || snag.state === 'closed') return { kind: 'skip', note: snag.state };
  if (snag.state === 'cancelled') return { kind: 'refused', reason: 'already_changed', message: snag.state };
  if (snag.state !== 'fix_submitted') return { kind: 'refused', reason: 'photos_missing', message: snag.state };
  await api.post(`/snags/${a.snagId ?? a.groupId}/submit`, { version: snag.version, idempotencyKey: a.id, ...(note ? { body: { note } } : {}) });
  return { kind: 'ok' };
}

/**
 * Field queue kind `snag_status`: the fixer submits the fix with an optional note. The action's group is the snag (it waits behind the queued
 * photos of the same snag); its payload holds what the sender needs: { snag_id, note? }.
 */
export const SNAG_STATUS_KIND = 'snag_status';
export interface SnagStatusPayload extends Record<string, unknown> { snag_id: string; note?: string }

/** Registers the sender. Called by the Field screen; apiSender maps a thrown ApiError to the shared outcome. */
export const registerSnagStatus = (): void => registerFieldSender(SNAG_STATUS_KIND, async (a) => {
  const p = (a.payload ?? {}) as Partial<SnagStatusPayload>;
  if (!p.snag_id) return { kind: 'refused', reason: 'unknown_kind', message: a.kind };
  const note = (p.note ?? '').trim().slice(0, 2000);
  return sendSnagSubmit({ ...a, snagId: p.snag_id }, note || undefined);
});
