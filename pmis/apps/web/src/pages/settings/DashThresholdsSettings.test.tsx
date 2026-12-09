import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings review item 1 (contract 0.15.2780): the dashboard thresholds. The defaults are the former code values. */
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/dashboard' });

describe('Dashboard thresholds (Settings > Screens > Dashboard)', () => {
  it('starts at the former code values and saves a change with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const f = await screen.findByTestId('dash-thresholds-stale_days');
    expect(f).toHaveValue(30);
    expect(screen.getByTestId('dash-thresholds-due_soon_days')).toHaveValue(7);
    expect(screen.getByTestId('dash-thresholds-save')).toBeDisabled();
    await u.clear(f);
    await u.type(f, '400');
    expect(screen.getByTestId('dash-thresholds-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('dash-thresholds-save')).toBeDisabled();
    await u.clear(f);
    await u.type(f, '45');
    await u.click(screen.getByTestId('dash-thresholds-save'));
    await u.type(await screen.findByTestId('dash-thresholds-dialog-reason'), 'Slower review cycle this quarter');
    await u.click(screen.getByTestId('dash-thresholds-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('dash-thresholds-stale_days')).toHaveValue(45));
    const cfg = await api.get<{ version: number; stale_days: number }>('/settings/dashboard-thresholds');
    expect(cfg).toMatchObject({ version: 1, stale_days: 45 });
  }, T);

  it('the server refuses a value outside its range, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/dashboard-thresholds');
    const ok = { stale_days: 30, due_soon_days: 7 };
    const put = (b: Record<string, unknown>, version = cur.version) => api.put('/settings/dashboard-thresholds', { version, body: { reason: 'Rules test', ...ok, ...b } });
    expect(await errCode(put({ stale_days: 366 }))).toBe('422:validation_failed');
    expect(await errCode(put({ due_soon_days: 91 }))).toBe('422:validation_failed');
    expect(await errCode(put({ due_soon_days: 0 }))).toBe('422:validation_failed');
    expect(await errCode(put({ reason: '' }))).toBe('422:validation_failed');
    expect(await errCode(put({}, cur.version + 5))).toBe('412:precondition_failed');
  }, T);
});
