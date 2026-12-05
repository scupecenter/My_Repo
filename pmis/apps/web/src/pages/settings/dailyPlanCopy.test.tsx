import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { App } from '@/App';
import { resetDailyPlanMock } from '@/mocks/handlers.dailyPlan';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** ENG-4 (contract 0.15.1473): the copy of the previous plan is a Settings option under Documents, Search, off by default, with its own reason and audit. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/daily-plan' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('copy previous day option', () => {
  it('is off by default, saves with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const box = await screen.findByTestId('daily-plan-copy-enabled');
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('daily-plan-copy-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('daily-plan-copy-save'));
    await u.type(await screen.findByTestId('daily-plan-copy-dialog-reason'), 'Planners want the copy');
    await u.click(screen.getByTestId('daily-plan-copy-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('daily-plan-copy-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('daily-plan-copy-enabled')).toBeChecked();
  }, 30_000);

  it('the server refuses a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/daily-plan/copy-previous');
    expect(await errCode(api.put('/settings/daily-plan/copy-previous', { version: cur.version, body: { enabled: false, reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/daily-plan/copy-previous', { version: cur.version + 5, body: { enabled: false, reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });

  it('the Daily Plan shows the Copy previous day button only while the option is on, and the copy adds a row', async () => {
    resetDailyPlanMock();
    await signIn('pm');
    const u = userEvent.setup();
    const cur = await api.get<{ version: number; enabled: boolean }>('/settings/daily-plan/copy-previous');
    if (cur.enabled) await api.put('/settings/daily-plan/copy-previous', { version: cur.version, body: { enabled: false, reason: 'Reset for test' } });
    const first = renderApp(<App />, { route: '/my-work/daily-plan?date=2026-11-22' });
    expect(await screen.findByTestId('daily-plan-row-TR101')).toBeInTheDocument();
    expect(screen.queryByTestId('daily-plan-copy-1')).toBeNull();
    first.unmount();
    const now = await api.get<{ version: number }>('/settings/daily-plan/copy-previous');
    await api.put('/settings/daily-plan/copy-previous', { version: now.version, body: { enabled: true, reason: 'Planners asked for it' } });
    renderApp(<App />, { route: '/my-work/daily-plan?date=2026-11-22' });
    await u.click(await screen.findByTestId('daily-plan-copy-1'));
    await waitFor(() => expect(screen.getByTestId('daily-plan-count')).toHaveTextContent('3 sites'));
  }, 30_000);
});
