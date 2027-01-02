import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings review item 3 (contract 0.15.2772): the schedules. The defaults are the former code hours. */
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/schedules' });

describe('Schedules (Settings > Data)', () => {
  it('starts at the former hours, saves a change with a reason, and runs a job now with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const d = await screen.findByTestId('schedules-daily');
    expect(d).toHaveValue('2');
    expect(screen.getByTestId('schedules-storage_purge')).toHaveValue('3');
    expect(screen.getByTestId('schedules-malware_rescan')).toHaveValue('4');
    expect(screen.getByTestId('schedules-integrity')).toHaveValue('3');
    expect(screen.getByTestId('schedules-save')).toBeDisabled();
    await pickSelect(u, d, '5');
    await u.click(screen.getByTestId('schedules-save'));
    await u.type(await screen.findByTestId('schedules-dialog-reason'), 'Move the daily job after the night shift');
    await u.click(screen.getByTestId('schedules-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('schedules-daily')).toHaveValue('5'));
    expect(await api.get<{ version: number; daily: number }>('/settings/schedules')).toMatchObject({ version: 1, daily: 5 });
    await u.click(screen.getByTestId('schedules-run-storage_purge'));
    await u.type(await screen.findByTestId('schedules-run-dialog-reason'), 'Check the purge after the change');
    await u.click(screen.getByTestId('schedules-run-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('schedules-run-dialog')).not.toBeInTheDocument());
  }, T);

  it('the server refuses an hour outside 0 to 23, an unknown job, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/schedules');
    const ok = { daily: 2, storage_purge: 3, malware_rescan: 4, integrity: 3 };
    const put = (b: Record<string, unknown>, version = cur.version) => api.put('/settings/schedules', { version, body: { reason: 'Rules test', ...ok, ...b } });
    expect(await errCode(put({ daily: 24 }))).toBe('422:validation_failed');
    expect(await errCode(put({ integrity: -1 }))).toBe('422:validation_failed');
    expect(await errCode(put({ reason: '' }))).toBe('422:validation_failed');
    expect(await errCode(put({}, cur.version + 5))).toBe('412:precondition_failed');
    expect(await errCode(api.post('/settings/schedules/run-now', { body: { code: 'nope', reason: 'Rules test' } }))).toBe('422:validation_failed');
  }, T);
});
