import type { Comment } from '@/api/types';

/** N-062 (0833) in the mock server: the switch of replies and field comments (on by default) and the rules a reply follows (one level, same record). */
export const threadCfg: { enabled: boolean; notify_parent_author: boolean; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: true, notify_parent_author: true, version: 1, updated_at: null, updated_by: null };

/** 5157 (AUD-WF-03, AUD-WF-07) in the mock server: the task options, both off by default. */
export const taskOptCfg: { d6_start_from_te_mos: boolean; comment_edit_minutes: number; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { d6_start_from_te_mos: false, comment_edit_minutes: 0, version: 1, updated_at: null, updated_by: null };

type Extra = { parent_id?: unknown; cell_key?: unknown };
/** The parent and field of a new comment, or the error the real server answers (422 for a refused reply, 404 for an unknown comment). */
export function threadFields(b: Extra, siblings: Comment[]): { parent_id: string | null; cell_key: string | null } | { error: 'off' | 'long' | 'nested' | 'missing' } {
  const parent = typeof b.parent_id === 'string' ? b.parent_id : null;
  const cell = typeof b.cell_key === 'string' && b.cell_key.trim() ? b.cell_key.trim() : null;
  if (!parent && !cell) return { parent_id: null, cell_key: null };
  if (!threadCfg.enabled) return { error: 'off' };
  if (cell && cell.length > 80) return { error: 'long' };
  let inherited: string | null = null;
  if (parent) {
    const p = siblings.find((x) => x.id === parent);
    if (!p) return { error: 'missing' };
    if (p.parent_id) return { error: 'nested' };
    inherited = p.cell_key ?? null;
  }
  return { parent_id: parent, cell_key: cell ?? inherited };
}
