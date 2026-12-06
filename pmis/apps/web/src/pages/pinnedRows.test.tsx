import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '@/App';
import { taskPinKey } from '@/lib/pinKeys';
import { db } from '@/mocks/db';
import { resetDailyPlanMock } from '@/mocks/handlers.dailyPlan';
import { renderApp, signIn } from '@/test/utils';
import { MyWork } from './MyWork';

// PIN-7: a pinned task or site row stays at the top of its section; the pins are the person's own (profile pin list).
const DAY = '2026-11-22';
const profilePins = async (): Promise<string[]> => ((db().profiles.pm?.ui_prefs?.sidebar as { pins?: string[] } | undefined)?.pins ?? []);

beforeEach(() => {
  localStorage.clear();
  if (db().profiles.pm) db().profiles.pm = { ...db().profiles.pm!, ui_prefs: {} };
  resetDailyPlanMock();
});

describe('Pinned rows (PIN-7)', () => {
  it('My Work: pinning a task moves it to the top of its bucket and keeps it there', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<MyWork />, { route: '/my-work' });
    await waitFor(() => expect(screen.getByTestId('my-work-count-do_now')).toHaveTextContent(/^[1-9]/));
    const order = () => within(screen.getByTestId('my-work-bucket-do_now')).queryAllByRole('listitem').map((x) => x.getAttribute('data-testid')).filter((x) => x?.startsWith('task-card-'));
    const before = order();
    expect(before.length).toBeGreaterThan(1);
    const picked = before[1]!.replace('task-card-', '');
    await u.click(screen.getByTestId(`my-work-pin-${picked}`));
    await waitFor(() => expect(order()[0]).toBe(`task-card-${picked}`));
    expect(await profilePins()).toEqual([taskPinKey(picked)]);
    // unpin puts it back where the list order has it
    await u.click(screen.getByTestId(`my-work-pin-${picked}`));
    await waitFor(() => expect(order()).toEqual(before));
    await waitFor(async () => expect(await profilePins()).toEqual([]));
  });

  it('Daily Plan: pinning a site row moves it to the top of the plan and survives a rerender', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const view = renderApp(<App />, { route: `/my-work/daily-plan?date=${DAY}` });
    expect(await screen.findByTestId('page-daily-plan')).toBeInTheDocument();
    const order = () => screen.getAllByTestId(/^daily-plan-row-[A-Z0-9]+$/).map((x) => x.getAttribute('data-testid'));
    await waitFor(() => expect(order().length).toBeGreaterThan(1));
    const before = order();
    const picked = before[1]!.replace('daily-plan-row-', '');
    await u.click(screen.getByTestId(`daily-plan-pin-${picked}`));
    await waitFor(() => expect(order()[0]).toBe(`daily-plan-row-${picked}`));
    await waitFor(async () => expect((await profilePins()).filter((k) => k.startsWith('plan.'))).toHaveLength(1));
    // a fresh mount reads the pins back from the profile
    view.unmount();
    renderApp(<App />, { route: `/my-work/daily-plan?date=${DAY}` });
    expect(await screen.findByTestId('page-daily-plan')).toBeInTheDocument();
    await waitFor(() => expect(order()[0]).toBe(`daily-plan-row-${picked}`));
  });

  it('moves the pins this browser kept before into the profile once', async () => {
    await signIn('pm');
    renderApp(<MyWork />, { route: '/my-work' });
    await waitFor(() => expect(screen.getByTestId('my-work-count-do_now')).toHaveTextContent(/^[1-9]/));
    const picked = within(screen.getByTestId('my-work-bucket-do_now')).queryAllByRole('listitem').map((x) => x.getAttribute('data-testid')).filter((x) => x?.startsWith('task-card-'))[1]!.replace('task-card-', '');
    cleanup();
    localStorage.setItem('pmis.rowpins.my-work', JSON.stringify([picked]));
    renderApp(<MyWork />, { route: '/my-work' });
    await waitFor(async () => expect(await profilePins()).toEqual([taskPinKey(picked)]));
    expect(localStorage.getItem('pmis.rowpins.my-work')).toBeNull();
  });
});
