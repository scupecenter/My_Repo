import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Contract 0.15.2774: the warehouse limits. The defaults are the former code values. */
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/warehouse-limits' });

describe('Warehouse limits (Settings > Data)', () => {
  it('starts at the former code values and saves a change with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const f = await screen.findByTestId('warehouse-limits-list_cap');
    expect(f).toHaveValue(500);
    expect(screen.getByTestId('warehouse-limits-flow_cap')).toHaveValue(300);
    expect(screen.getByTestId('warehouse-limits-save')).toBeDisabled();
    await u.clear(f);
    await u.type(f, '6000');
    expect(screen.getByTestId('warehouse-limits-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('warehouse-limits-save')).toBeDisabled();
    await u.clear(f);
    await u.type(f, '800');
    await u.click(screen.getByTestId('warehouse-limits-save'));
    await u.type(await screen.findByTestId('warehouse-limits-dialog-reason'), 'More suppliers than the old cap');
    await u.click(screen.getByTestId('warehouse-limits-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('warehouse-limits-list_cap')).toHaveValue(800));
    const cfg = await api.get<{ version: number; list_cap: number; flow_cap: number }>('/settings/warehouse-limits');
    expect(cfg).toMatchObject({ version: 1, list_cap: 800, flow_cap: 300 });
  }, T);

  it('the server refuses a value outside its range, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/warehouse-limits');
    const ok = { list_cap: 500, flow_cap: 300 };
    const put = (b: Record<string, unknown>, version = cur.version) => api.put('/settings/warehouse-limits', { version, body: { reason: 'Rules test', ...ok, ...b } });
    expect(await errCode(put({ list_cap: 5001 }))).toBe('422:validation_failed');
    expect(await errCode(put({ flow_cap: 49 }))).toBe('422:validation_failed');
    expect(await errCode(put({ reason: '' }))).toBe('422:validation_failed');
    expect(await errCode(put({}, cur.version + 5))).toBe('412:precondition_failed');
  }, T);
});
