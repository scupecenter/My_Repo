import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { TaskSummary } from '@/api/types';
import { setExtra } from '@/lib/uiExtras';
import { renderApp } from '@/test/utils';
import { PageHeader } from './PageHeader';
import { RelDue } from './TaskTiming';

/** Batch 7 display extras: relative due dates in the task lists, and the last-loaded time in the page header. */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const mk = (o: { due?: string; state?: TaskSummary['state'] }): TaskSummary => ({
  id: 't-rel', site_id: 's-1', site_code: 'SYN', task_code: 'T-REL', name_en: 'Task', name_ar: 'مهمة', stage_code: 'MS1', state: o.state ?? 'entry', version: 1,
  current_level: 1, levels_required: 1, planned_date: null, actual_date: null, slots_filled: 0, slots_required: 0, return_count: 0, lock_reasons: [],
  ball_in_court: { level: 1, level_kind: 'entry', holders: [], since: null, held_wd: 0 },
  sla: { min_wd: 1, max_wd: 3, elapsed_wd: 1, colour: 'green', late_wd: 0, left_wd: 2, measured: true, due_date: o.due ?? null },
  idle_working_days: 0, stale: false, stale_after_wd: 2, last_activity_at: '2026-12-09T08:00:00.000Z',
});

describe('relative due date', () => {
  it('shows the due date as a relative word in its band, and nothing once finished', async () => {
    const { unmount } = renderApp(<RelDue task={mk({ due: day(1) })} />);
    expect(screen.getByTestId('reldue-t-rel')).toHaveTextContent('tomorrow');
    expect(screen.getByTestId('reldue-t-rel')).toHaveAttribute('data-band', 'soon');
    unmount();

    renderApp(<RelDue task={mk({ due: day(-1) })} />);
    expect(screen.getByTestId('reldue-t-rel')).toHaveTextContent('yesterday');
    expect(screen.getByTestId('reldue-t-rel')).toHaveAttribute('data-band', 'late');

    renderApp(<RelDue task={mk({ due: day(5) })} />);
    expect(screen.getAllByTestId('reldue-t-rel')[1]).toHaveAttribute('data-band', 'week');

    renderApp(<RelDue task={mk({ due: day(10) })} />);
    expect(screen.getAllByTestId('reldue-t-rel')[2]).toHaveAttribute('data-band', 'later');

    renderApp(<RelDue task={mk({ due: day(1), state: 'approved' })} />);
    expect(screen.queryAllByTestId('reldue-t-rel')).toHaveLength(3); // the finished task adds none
  });

  it('stays hidden when the extra is switched off on this device', () => {
    setExtra('relative_due', false);
    renderApp(<RelDue task={mk({ due: day(1) })} />);
    expect(screen.queryByTestId('reldue-t-rel')).toBeNull();
    setExtra('relative_due', true);
  });
});

describe('last updated in the page header', () => {
  it('shows when the data was last loaded, with a button to load it again', () => {
    renderApp(<PageHeader title="Page" />);
    expect(screen.getByTestId('last-updated')).toHaveTextContent('Not loaded yet');
    expect(screen.getByTestId('last-updated-refetch')).toBeInTheDocument();
  });

  it('stays hidden when the extra is switched off on this device', () => {
    setExtra('last_updated', false);
    renderApp(<PageHeader title="Page" />);
    expect(screen.queryByTestId('last-updated')).toBeNull();
    setExtra('last_updated', true);
  });
});
