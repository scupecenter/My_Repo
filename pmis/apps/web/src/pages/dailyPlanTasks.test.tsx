import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { RowTasksPanel } from './DailyPlanTasks';

const setType = vi.fn();
const setTask = vi.fn();
vi.mock('@/api/dailyPlan', () => ({
  useDailyPlanSettings: () => ({ data: { work_types: [{ code: 'MS3', label_en: 'Civil' }, { code: 'MS4', label_en: 'Install' }], ready_check: true } }),
  useRowTasks: (row: string | null) => ({ data: row ? {
    row_id: row, work_type: 'MS3', blockers: { procurement: false, access: true },
    tasks: [
      { task_id: 't1', code: 'C1', name_en: 'Excavation', stage: 'MS3', state: 'open', selected: true, ready: true, done: false },
      { task_id: 't2', code: 'C2', name_en: 'Rebar', stage: 'MS3', state: 'locked', selected: false, ready: false, done: false },
      { task_id: 't3', code: 'C3', name_en: 'Slab', stage: 'MS3', state: 'approved', selected: true, ready: false, done: true, carried: true },
    ] } : undefined }),
  useRowTaskOps: () => ({ setType: { mutate: setType, isPending: false, error: null }, setTask: { mutate: setTask, isPending: false, error: null } }),
}));

describe('Plan row work link (1534)', () => {
  it('lists the tasks with ready dots, done and carried marks, and the site blocker', () => {
    render(<RowTasksPanel rowId="r1" canEdit />);
    expect(screen.getByTestId('dp-work-dot-C1')).toBeInTheDocument();
    expect(screen.getByTestId('dp-work-dot-C2')).toBeInTheDocument();
    expect(screen.queryByTestId('dp-work-dot-C3')).toBeNull();
    expect(screen.getByTestId('dp-work-done-C3')).toBeInTheDocument();
    expect(screen.getByTestId('dp-work-blocked-access')).toBeInTheDocument();
    expect(screen.queryByTestId('dp-work-blocked-procurement')).toBeNull();
  });
  it('ticks a task and changes the work type through the doors', async () => {
    render(<RowTasksPanel rowId="r1" canEdit />);
    const u = userEvent.setup();
    await u.click(screen.getByRole('checkbox', { name: /Rebar/ }));
    expect(setTask).toHaveBeenCalledWith({ task: 't2', selected: true });
    await u.selectOptions(screen.getByTestId('dp-work-type'), 'MS4');
    expect(setType).toHaveBeenCalledWith({ work_type: 'MS4' });
  });
  it('asks to save a row that is not stored yet', () => {
    render(<RowTasksPanel rowId={null} canEdit />);
    expect(screen.getByTestId('dp-work-save-first')).toBeInTheDocument();
  });
});
