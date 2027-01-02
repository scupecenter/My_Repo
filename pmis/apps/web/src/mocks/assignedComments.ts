import type { AssignedComment, Comment } from '@/api/types';
import { viewer } from './db';
import { staffRef, uid } from './ids';
import { STAFF } from './staff';

/** FT-38 (4286) in the mock server: the switch (on by default) and the rules an assignment follows (active assignee, due date when required, nothing when off). */
export const assignedCfg: { enabled: boolean; notify_assignee: boolean; require_due_date: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: true, notify_assignee: true, require_due_date: false, version: 1, updated_at: null, updated_by: null };

type Extra = { assignee_id?: unknown; assignment_due_on?: unknown };
/** The assignment of a new comment, or the error the real server answers (422). */
export function assignmentOf(b: Extra): Comment['assignment'] | { error: string } {
  if (typeof b.assignee_id !== 'string') return null;
  if (!assignedCfg.enabled) return { error: 'off' };
  const due = typeof b.assignment_due_on === 'string' && b.assignment_due_on ? b.assignment_due_on : null;
  if (assignedCfg.require_due_date && !due) return { error: 'due' };
  const s = STAFF.find((x) => uid(x.employee_id) === b.assignee_id && x.status === 'active');
  if (!s) return { error: 'assignee' };
  const v = viewer();
  const me = v?.employee_id ? STAFF.find((x) => x.employee_id === v.employee_id) : undefined;
  return { assignee: staffRef(s), assigned_by: me ? staffRef(me) : null, due_on: due, done_at: null };
}

/** One comment as the assigned list returns it. */
export function assignedJson(c: Comment): AssignedComment {
  const a = c.assignment;
  const today = new Date().toISOString().slice(0, 10);
  return {
    id: c.id, body: c.body, author_id: c.author.id, assignee_id: a?.assignee.id ?? null, assigned_by: a?.assigned_by?.id ?? null, assigned_at: null,
    due_on: a?.due_on ?? null, done_at: a?.done_at ?? null, done_by: null, overdue: !!a && !a.done_at && !!a.due_on && a.due_on < today, created_at: c.created_at,
  };
}
