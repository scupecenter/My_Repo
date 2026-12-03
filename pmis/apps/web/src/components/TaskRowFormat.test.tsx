import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { FormatApi } from './useFormatRules';
import { TaskRow, type TaskRowTask } from './TaskRow';
import { renderApp } from '@/test/utils';
import { cellRule, rowRule, TONE_STYLE, type FormatRule } from '@/lib/condFormat';

/** R3-40: the task timeline (no column chooser) takes the person's rules bound to the fields of the task; display only. */
const stages = [{ code: 'S1', name_en: 'Stage', name_ar: null, tasks: [
  { id: 't1', task_code: 'A-1', name_en: 'Late task', name_ar: null, state: 'in_progress', planned_date: '2020-01-01', actual_date: null },
  { id: 't2', task_code: 'A-2', name_en: 'Fine task', name_ar: null, state: 'done', planned_date: '2999-01-01', actual_date: '2999-01-01' },
] }] as unknown as Parameters<typeof TaskRow>[0]['stages'];
const val = (x: TaskRowTask, c: string) => ({ v: c === 'planned' ? x.planned_date : c === 'code' ? x.task_code : c === 'state' ? x.state : undefined });
const api = (rules: FormatRule[]): FormatApi<TaskRowTask> => {
  const now = new Date();
  return {
    formatCols: [],
    rowRule: (x) => rowRule(rules, (c) => val(x, c), now),
    cellRule: (x, c) => cellRule(rules, c, val(x, c).v, now, undefined),
    text: () => '',
    style: (r, cell) => (r ? { ...TONE_STYLE[r.tone], ...(cell ? { borderInlineStart: '3px solid currentColor' } : {}) } : undefined),
  };
};

describe('conditional formatting in the task timeline', () => {
  it('changes nothing without rules', () => {
    renderApp(<TaskRow stages={stages} onOpen={() => undefined} fmt={api([])} />);
    expect(document.querySelectorAll('[data-fmt]:not([data-fmt=""])').length).toBe(0);
  });
  it('colours only the cell that meets a cell rule', async () => {
    renderApp(<TaskRow stages={stages} onOpen={() => undefined} fmt={api([{ id: 'r1', col: 'planned', op: 'days_past', value: 7, tone: 'red', scope: 'cell' }])} />);
    await screen.findByTestId('task-row');
    const hit = document.querySelectorAll('[data-fmt="red"]');
    expect(hit.length).toBe(1);
    expect(hit[0]).toHaveTextContent('2020-01-01');
  });
  it('a row rule colours the whole task column', async () => {
    renderApp(<TaskRow stages={stages} onOpen={() => undefined} fmt={api([{ id: 'r2', col: 'state', op: 'eq', value: 'in_progress', tone: 'amber', scope: 'row' }])} />);
    await screen.findByTestId('task-row');
    expect(document.querySelectorAll('[data-fmt="amber"]').length).toBe(4);
  });
});
