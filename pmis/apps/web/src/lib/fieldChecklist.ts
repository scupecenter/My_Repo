import { api } from '@/api/client';
import type { FieldAction } from './fieldOutbox';
import { registerFieldSender } from './fieldSync';

/**
 * Field mode checklist ticks (WH-5, contract 0.15.1605). A tick or untick on a checklist item of a task made on the device is a queued action of kind
 * "checklist_tick": it is sent with PATCH /tasks/{task}/checklist/{item} and the body {done}. Setting a value is repeatable, so a replay after a lost answer
 * changes nothing. The ticks of one task go in the order made and stop together when one needs attention. The server checks the rights again; nothing here is a permission.
 */
export const TICK_KIND = 'checklist_tick';

export interface TickPayload { taskId: string; itemId: string; done: boolean }

export function tickAction(taskId: string, itemId: string, done: boolean, label: string): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> {
  return { kind: TICK_KIND, groupId: `task-${taskId}`, label, payload: { taskId, itemId, done } satisfies TickPayload };
}

export function tickPayload(a: FieldAction): TickPayload | null {
  const p = a.payload as Partial<TickPayload> | undefined;
  return p && typeof p.taskId === 'string' && typeof p.itemId === 'string' && typeof p.done === 'boolean' ? { taskId: p.taskId, itemId: p.itemId, done: p.done } : null;
}

/** The state each item will have once the waiting ticks are sent: the last waiting tick of an item wins. */
export function pendingTicks(queue: FieldAction[], taskId: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const a of queue) {
    if (a.kind !== TICK_KIND || a.state === 'done') continue;
    const p = tickPayload(a);
    if (p && p.taskId === taskId) out.set(p.itemId, p.done);
  }
  return out;
}

registerFieldSender(TICK_KIND, async (a) => {
  const p = tickPayload(a);
  if (!p) return { kind: 'skip', note: 'no item' };
  await api.patch(`/tasks/${p.taskId}/checklist/${p.itemId}`, { body: { done: p.done } });
  return { kind: 'ok' };
});
