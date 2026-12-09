import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import type { SiteTasks, TaskSummary } from '@/api/types';
import { TaskGrid } from './TaskGrid';

// The writes go through the same one-cell save as the inline editor; the spy stands in for the mutation.
const mutate = vi.hoisted(() => vi.fn());
vi.mock('@/api/sites', async (importOriginal) => {
  const m = await importOriginal<typeof import('@/api/sites')>();
  return { ...m, useDatePatch: () => ({ mutate }) };
});

const task = (id: string, code: string, state: string, planned: string | null) =>
  ({ id, task_code: code, name_en: `Task ${code}`, name_ar: `مهمة ${code}`, state, planned_date: planned, actual_date: null, version: 1 }) as unknown as TaskSummary;
const stages = (tasks: TaskSummary[]): SiteTasks['stages'] => [{ code: 'ST1', name_en: 'Stage 1', name_ar: 'المرحلة ١', tasks } as never];

const clip = () => {
  const data: Record<string, string> = {};
  return { data, stub: { setData: (k: string, v: string) => { data[k] = v; }, getData: (k: string) => data[k] ?? '' } };
};
const body = () => screen.getByTestId('task-grid-body');
const selectRect = (fromId: string, toId?: string, field = 'plan') => {
  fireEvent.mouseDown(screen.getByTestId(`grid-cell-${fromId}-${field}`));
  if (toId) fireEvent.mouseDown(screen.getByTestId(`grid-cell-${toId}-${field}`), { shiftKey: true });
};
const grid = () => renderApp(<TaskGrid siteId="s1" onOpen={() => {}} stages={stages([task('t1', 'A1', 'entry', '2026-01-10'), task('t2', 'A2', 'entry', '2026-01-11'), task('t3', 'A3', 'approved', '2026-01-12')])} />);

describe('TaskGrid range edit (N-054)', () => {
  beforeEach(() => { mutate.mockClear(); localStorage.clear(); sessionStorage.clear(); });

  it('copies the selected range as spreadsheet text', () => {
    grid();
    selectRect('t1', 't2');
    const c = clip();
    fireEvent.copy(body(), { clipboardData: c.stub });
    expect(c.data['text/plain']).toBe('2026-01-10\n2026-01-11');
  });

  it('extends the range with Shift+Arrow and copies the keyboard columns', () => {
    grid();
    fireEvent.keyDown(body(), { key: 'ArrowDown' }); // row 0 is the stage head; land on t1, code column
    fireEvent.keyDown(body(), { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(body(), { key: 'ArrowRight', shiftKey: true }); // extend to the plan column
    const c = clip();
    fireEvent.copy(body(), { clipboardData: c.stub });
    expect(c.data['text/plain']).toBe('A1\t2026-01-10\nA2\t2026-01-11');
  });

  it('pastes a block from the top-left cell through the one-cell save', () => {
    grid();
    selectRect('t1', 't2');
    fireEvent.paste(body(), { clipboardData: { getData: () => '2026-02-01\n2026-02-02', setData: () => {} } });
    expect(mutate).toHaveBeenCalledTimes(2);
    expect(mutate).toHaveBeenCalledWith({ task: expect.objectContaining({ id: 't1' }), patch: { planned_date: '2026-02-01' } }, expect.anything());
    expect(mutate).toHaveBeenCalledWith({ task: expect.objectContaining({ id: 't2' }), patch: { planned_date: '2026-02-02' } }, expect.anything());
    expect(screen.getByTestId('task-grid-range-note')).toHaveTextContent('2 cells saved, 0 skipped');
  });

  it('fills the range from one pasted value and with Ctrl+D', () => {
    grid();
    selectRect('t1', 't2');
    fireEvent.paste(body(), { clipboardData: { getData: () => '2026-03-03', setData: () => {} } });
    expect(mutate).toHaveBeenCalledTimes(2);
    expect(mutate).toHaveBeenCalledWith({ task: expect.objectContaining({ id: 't2' }), patch: { planned_date: '2026-03-03' } }, expect.anything());
    mutate.mockClear();
    fireEvent.keyDown(body(), { key: 'd', ctrlKey: true });
    expect(mutate).toHaveBeenCalledWith({ task: expect.objectContaining({ id: 't2' }), patch: { planned_date: '2026-01-10' } }, expect.anything());
  });

  it('skips and counts cells that cannot take the value', () => {
    grid();
    selectRect('t1', 't3');
    fireEvent.paste(body(), { clipboardData: { getData: () => '2026-02-01\nnot-a-date\n2026-02-03', setData: () => {} } });
    expect(mutate).toHaveBeenCalledTimes(1); // t2 rejected (not a date), t3 locked (approved)
    expect(screen.getByTestId('task-grid-range-note')).toHaveTextContent('1 cells saved, 2 skipped');
  });

  it('does nothing when the Display option rangeedit is off', () => {
    localStorage.setItem('pmis.table.task-grid.anon', JSON.stringify({ display: { rangeedit: false }, hidden: [], width: {}, order: [] }));
    grid();
    selectRect('t1', 't2');
    const c = clip();
    fireEvent.copy(body(), { clipboardData: c.stub });
    expect(c.data['text/plain']).toBeUndefined();
    fireEvent.paste(body(), { clipboardData: { getData: () => '2026-03-03', setData: () => {} } });
    expect(mutate).not.toHaveBeenCalled();
  });
});
