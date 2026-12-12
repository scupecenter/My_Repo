import { api } from '@/api/client';
import type { FieldAction } from './fieldOutbox';
import { registerFieldSender } from './fieldSync';

/**
 * Field mode comments outbox (WH-5, contract 0.15.1595). A comment on a task made on the device is a queued action of kind "comment": it is sent with
 * POST /tasks/{id}/comments, the action id as Idempotency-Key (a replay after a lost answer writes no second comment). Comments of one task go in the order written
 * and stop together when one needs attention. The server checks the rights again; nothing here is a permission.
 */
export const COMMENT_KIND = 'comment';

export interface CommentPayload { taskId: string; body: string }

export function commentAction(taskId: string, body: string, label: string): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> {
  return { kind: COMMENT_KIND, groupId: `task-${taskId}`, label, payload: { taskId, body } satisfies CommentPayload };
}

export function commentPayload(a: FieldAction): CommentPayload | null {
  const p = a.payload as Partial<CommentPayload> | undefined;
  return p && typeof p.taskId === 'string' && typeof p.body === 'string' && p.body.trim() ? { taskId: p.taskId, body: p.body } : null;
}

registerFieldSender(COMMENT_KIND, async (a) => {
  const p = commentPayload(a);
  if (!p) return { kind: 'skip', note: 'no text' };
  await api.post(`/tasks/${p.taskId}/comments`, { body: { body: p.body }, idempotencyKey: a.id });
  return { kind: 'ok' };
});
