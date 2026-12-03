import type { TaskDetail } from '@/api/types';

/** The parts of a task entry the "Copy to another site" action can carry over. */
export type CopyField = 'planned_date' | 'actual_start' | 'actual_date' | 'values';
export const COPY_FIELDS: CopyField[] = ['planned_date', 'actual_start', 'actual_date', 'values'];
export type CopyPatch = Partial<Record<'planned_date' | 'actual_start' | 'actual_date', string>> & { values?: Record<string, unknown> };

export type CopyStatus = 'loading' | 'missing' | 'locked' | 'ready' | 'same' | 'needs_overwrite';
export type CopyPlan = {
  status: CopyStatus;
  patch: CopyPatch;
  /** the fields the write would change on the target (what is new) */
  writes: CopyField[];
  /** the subset of `writes` where the target already has a different value (what is overwritten) */
  overwrites: CopyField[];
  /** entry-value keys written, and the ones of them that the target already holds */
  valueKeys: string[];
  valueOverwrites: string[];
};

const has = (v: unknown) => v !== null && v !== undefined && v !== '';
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const valuesOf = (t: Pick<TaskDetail, 'values'>) => ((t.values ?? {}) as Record<string, unknown>);

/** What the source holds for each field (a field the source leaves empty is never copied, so it cannot blank the target). */
export function sourceHas(src: TaskDetail, f: CopyField): boolean {
  if (f === 'values') return Object.values(valuesOf(src)).some(has);
  return has(src[f]);
}

/** The dry run for one target: which fields would be written, which of them replace something, and whether the write is allowed at all. */
export function planCopy(src: TaskDetail, target: TaskDetail | null | undefined, fields: ReadonlySet<CopyField>, overwrite: boolean): CopyPlan {
  const empty: CopyPlan = { status: 'loading', patch: {}, writes: [], overwrites: [], valueKeys: [], valueOverwrites: [] };
  if (target === undefined) return empty;
  if (target === null) return { ...empty, status: 'missing' };
  if (!target.allowed_actions.some((a) => a.action === 'edit')) return { ...empty, status: 'locked' };
  // workflow version 2+: a milestone task's actual date is set by the system, never typed
  const auto = target.is_milestone_task === true && (target.workflow_version ?? 1) >= 2;
  const patch: CopyPatch = {};
  const writes: CopyField[] = [], overwrites: CopyField[] = [];
  for (const f of ['planned_date', 'actual_start', 'actual_date'] as const) {
    if (!fields.has(f) || !has(src[f]) || (f === 'actual_date' && auto) || same(src[f], target[f])) continue;
    patch[f] = src[f] as string;
    writes.push(f);
    if (has(target[f])) overwrites.push(f);
  }
  const valueKeys: string[] = [], valueOverwrites: string[] = [];
  if (fields.has('values')) {
    const sv = valuesOf(src), tv = valuesOf(target), out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(sv)) {
      if (!has(v) || same(v, tv[k])) continue;
      out[k] = v;
      valueKeys.push(k);
      if (has(tv[k])) valueOverwrites.push(k);
    }
    if (valueKeys.length) { patch.values = out; writes.push('values'); if (valueOverwrites.length) overwrites.push('values'); }
  }
  const status: CopyStatus = !writes.length ? 'same' : overwrites.length && !overwrite ? 'needs_overwrite' : 'ready';
  return { status, patch, writes, overwrites, valueKeys, valueOverwrites };
}
