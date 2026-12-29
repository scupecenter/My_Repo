import { describe, expect, it } from 'vitest';
import type { TaskDetail } from '@/api/types';
import { planCopy, sourceHas, type CopyField } from './taskCopy';

const task = (o: Record<string, unknown> = {}) => ({ id: 't', version: 1, planned_date: null, actual_start: null, actual_date: null, values: {}, allowed_actions: [{ action: 'edit' }], ...o }) as unknown as TaskDetail;
const ALL = new Set<CopyField>(['planned_date', 'actual_start', 'actual_date', 'values']);
const src = task({ planned_date: '2026-01-05', actual_start: '2026-01-06', actual_date: '2026-01-09', values: { a: 'x', b: null, c: 3 } });

describe('copy task entries to another site: the dry run', () => {
  it('writes the dates and the filled values, never an empty one', () => {
    const p = planCopy(src, task(), ALL, false);
    expect(p.status).toBe('ready');
    expect(p.patch).toEqual({ planned_date: '2026-01-05', actual_start: '2026-01-06', actual_date: '2026-01-09', values: { a: 'x', c: 3 } });
    expect(p.overwrites).toEqual([]);
  });
  it('a field the source leaves empty is not copied (it cannot blank the target)', () => {
    expect(sourceHas(task(), 'planned_date')).toBe(false);
    expect(planCopy(task({ planned_date: '2026-02-01' }), task({ planned_date: '2026-03-01' }), new Set<CopyField>(['actual_date']), true).status).toBe('same');
  });
  it('asks before replacing: a target that holds a different value is not written unless replacing is allowed', () => {
    const target = task({ planned_date: '2026-02-02', values: { a: 'old' } });
    const refused = planCopy(src, target, ALL, false);
    expect(refused.status).toBe('needs_overwrite');
    expect(refused.overwrites).toEqual(['planned_date', 'values']);
    expect(refused.valueOverwrites).toEqual(['a']);
    expect(planCopy(src, target, ALL, true).status).toBe('ready');
  });
  it('only the chosen fields are written, and what is already equal is left alone', () => {
    const p = planCopy(src, task({ actual_start: '2026-01-06' }), new Set<CopyField>(['actual_start', 'actual_date']), false);
    expect(p.patch).toEqual({ actual_date: '2026-01-09' });
  });
  it('is refused for a missing task and a task the person cannot edit; a milestone actual date is automatic', () => {
    expect(planCopy(src, null, ALL, false).status).toBe('missing');
    expect(planCopy(src, task({ allowed_actions: [] }), ALL, false).status).toBe('locked');
    expect(planCopy(src, undefined, ALL, false).status).toBe('loading');
    const ms = planCopy(src, task({ is_milestone_task: true, workflow_version: 2 }), ALL, false);
    expect(ms.patch.actual_date).toBeUndefined();
    expect(ms.patch.planned_date).toBe('2026-01-05');
  });
});
