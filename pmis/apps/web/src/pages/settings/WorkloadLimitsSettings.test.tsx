import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Links and relations gap 36 (contract 0.15.4132): the workload limits. Both are 0 (no limit) by default. */
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/capacity' });

describe('Workload limits (Settings > Screens > Capacity)', () => {
  it('starts with no limit and saves a change with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const f = await screen.findByTestId('workload-limits-open_per_person');
    expect(f).toHaveValue(0);
    expect(screen.getByTestId('workload-limits-late_per_person')).toHaveValue(0);
    expect(screen.getByTestId('workload-limits-save')).toBeDisabled();
    await u.clear(f);
    await u.type(f, '600');
    expect(screen.getByTestId('workload-limits-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('workload-limits-save')).toBeDisabled();
    await u.clear(f);
    await u.type(f, '45');
    await u.click(screen.getByTestId('workload-limits-save'));
    await u.type(await screen.findByTestId('workload-limits-dialog-reason'), 'Slower review cycle this quarter');
    await u.click(screen.getByTestId('workload-limits-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('workload-limits-open_per_person')).toHaveValue(45));
    const cfg = await api.get<{ version: number; open_per_person: number }>('/settings/workload-limits');
    expect(cfg).toMatchObject({ version: 1, open_per_person: 45 });
  }, T);

  it('the server refuses a value outside its range, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/workload-limits');
    const ok = { open_per_person: 0, late_per_person: 0 };
    const put = (b: Record<string, unknown>, version = cur.version) => api.put('/settings/workload-limits', { version, body: { reason: 'Rules test', ...ok, ...b } });
    expect(await errCode(put({ open_per_person: 501 }))).toBe('422:validation_failed');
    expect(await errCode(put({ late_per_person: 201 }))).toBe('422:validation_failed');
    expect(await errCode(put({ late_per_person: 201 }))).toBe('422:validation_failed');
    expect(await errCode(put({ reason: '' }))).toBe('422:validation_failed');
    expect(await errCode(put({}, cur.version + 5))).toBe('412:precondition_failed');
  }, T);
});
