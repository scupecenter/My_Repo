import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Contract 0.15.1220: the activities of the CW and TE dashboard tabs, editable in Settings > Dashboard with their own reason and audit. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/dashboard' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('dashboard tab activities', () => {
  it('shows the defaults, saves a change with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const cw = await screen.findByTestId('tab-activities-cw', {}, { timeout: 8000 });
    expect(cw).toHaveValue('A2, A4');
    expect(screen.getByTestId('tab-activities-te')).toHaveValue('A5, A6, A7');
    expect(screen.getByTestId('tab-activities-save')).toBeDisabled();
    await u.clear(cw);
    await u.type(cw, 'a2');
    await u.click(screen.getByTestId('tab-activities-save'));
    await u.type(await screen.findByTestId('tab-activities-dialog-reason'), 'Owner narrowed the CW tab');
    await u.click(screen.getByTestId('tab-activities-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('tab-activities-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('tab-activities-cw')).toHaveValue('A2');
  }, 30_000);

  it('the server refuses an empty list, a repeated code and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/dashboard/tab-activities');
    const body = { cw: ['A2'], te: ['A5'], reason: 'Range test' };
    expect(await errCode(api.put('/settings/dashboard/tab-activities', { version: cur.version, body: { ...body, cw: [] } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/dashboard/tab-activities', { version: cur.version, body: { ...body, te: ['A5', 'A5'] } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/dashboard/tab-activities', { version: cur.version + 5, body }))).toBe('412:precondition_failed');
  });
});
