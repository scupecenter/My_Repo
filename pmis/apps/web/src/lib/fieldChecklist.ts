import { api } from '@/api/client';
import type { FieldAction } from './fieldOutbox';
import { registerFieldSender, type SendOutcome } from './fieldSync';

/**
 * Field queue kind `checklist_tick`: a tick (or an untick) of one checklist item of a task, done on site without a connection.
 * It is the normal route (PATCH /tasks/{task_id}/checklist/{item_id}); a tick sets a state, so a replay changes nothing.
 * The server checks the rights again. The action's group is the task; its payload holds what the sender needs: { task_id, item_id, done }.
 */
export const CHECKLIST_KIND = 'checklist_tick';
export interface ChecklistPayload extends Record<string, unknown> { task_id: string; item_id: string; done: boolean }

export async function sendChecklistTick(a: FieldAction): Promise<SendOutcome> {
  const p = (a.payload ?? {}) as Partial<ChecklistPayload>;
  if (!p.task_id || !p.item_id || typeof p.done !== 'boolean') return { kind: 'refused', reason: 'unknown_kind', message: a.kind };
  await api.patch(`/tasks/${p.task_id}/checklist/${p.item_id}`, { idempotencyKey: a.id, body: { done: p.done } });
  return { kind: 'ok' };
}

/** The state each item will have once the waiting ticks are sent: the last queued tick of an item wins, and a sent tick no longer counts. */
export function pendingTicks(queue: FieldAction[], taskId: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const a of queue) {
    if (a.kind !== CHECKLIST_KIND || a.state === 'done' || a.groupId !== taskId) continue;
    const p = a.payload as Partial<ChecklistPayload> | undefined;
    if (p && typeof p.item_id === 'string' && typeof p.done === 'boolean') out.set(p.item_id, p.done);
  }
  return out;
}

/** Registers the sender. Called by the Field screen; apiSender maps a thrown ApiError to the shared outcome. */
export const registerChecklistTick = (): void => registerFieldSender(CHECKLIST_KIND, sendChecklistTick);
