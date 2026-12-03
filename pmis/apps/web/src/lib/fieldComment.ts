import { api } from '@/api/client';
import type { FieldAction } from './fieldOutbox';
import { registerFieldSender, type SendOutcome } from './fieldSync';

/**
 * Field queue kind `comment`: a comment on one of the person's tasks, written on site without a connection and sent when it returns.
 * It is the normal comment route (POST /tasks/{task_id}/comments); the server checks the rights again and a comment is never a door to anything else.
 * The action's group is the task; its payload holds what the sender needs: { task_id, body }.
 */
export const COMMENT_KIND = 'comment';
export interface CommentPayload extends Record<string, unknown> { task_id: string; body: string }

export async function sendComment(a: FieldAction): Promise<SendOutcome> {
  const p = (a.payload ?? {}) as Partial<CommentPayload>;
  const body = (p.body ?? '').trim().slice(0, 4000);
  if (!p.task_id || !body) return { kind: 'refused', reason: 'unknown_kind', message: a.kind };
  await api.post(`/tasks/${p.task_id}/comments`, { idempotencyKey: a.id, body: { body } });
  return { kind: 'ok' };
}

/** Registers the sender. Called by the Field screen; apiSender maps a thrown ApiError to the shared outcome. */
export const registerComment = (): void => registerFieldSender(COMMENT_KIND, sendComment);
