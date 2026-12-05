import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { TaskSummary } from '@/api/types';
import { renderApp, signIn } from '@/test/utils';
import { MyWork, TaskCard } from './MyWork';

/**
 * SC-2 (contract 0.15.1503): an open task of a cancelled site carries the "Site cancelled" marker, derived live by the API, and drops out of
 * My Work; withdrawing the cancellation brings it back by itself (nothing stored).
 */
const CANCELLED = '10000000-0000-4000-8000-000000000003'; // mock task MI129 / A3: its site is cancelled
const VISIBLE = '10000000-0000-4000-8000-000000000001'; // mock task WM105 / D14: ordinary open task

describe('site cancelled marker (SC-2)', () => {
  it('marks a card whose site is cancelled and stays quiet otherwise', async () => {
    const cancelled = { id: CANCELLED, site_id: '20000000-0000-4000-8000-000000000003', site_code: 'MI129', site_cancelled: true, task_code: 'A3', name_en: 'Contract', stage_code: 'site_release', state: 'in_approval', version: 1 } as TaskSummary;
    renderApp(<TaskCard task={cancelled} />);
    expect(await screen.findByTestId(`site-cancelled-${CANCELLED}`)).toBeTruthy();
    const ordinary = { ...cancelled, id: VISIBLE, site_cancelled: false };
    renderApp(<TaskCard task={ordinary} />);
    expect(screen.queryByTestId(`site-cancelled-${VISIBLE}`)).toBeNull();
  });

  it('My Work leaves out the tasks of cancelled sites (en)', async () => {
    await signIn('pm');
    renderApp(<MyWork />, { route: '/my-work?layout=board' });
    await screen.findByTestId(`board-task-${VISIBLE}`);
    expect(screen.queryByTestId(`board-task-${CANCELLED}`)).toBeNull();
  });

  it('My Work leaves out the tasks of cancelled sites (ar)', async () => {
    await signIn('pm');
    renderApp(<MyWork />, { route: '/my-work?layout=board', locale: 'ar' });
    await screen.findByTestId(`board-task-${VISIBLE}`);
    expect(screen.queryByTestId(`board-task-${CANCELLED}`)).toBeNull();
  });
});
