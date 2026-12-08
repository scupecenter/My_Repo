import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';
import { Warehouse } from './Warehouse';

/** Warehouse lots (migration 1510): the stock screen shows nothing about lots while the option is off, and lists the lots oldest expiry first once it is on. */
/** Warehouse lots (migration 3822): the stock screen shows nothing about lots while the option is off, and lists the lots oldest expiry first once it is on. */
describe('Warehouse stock per lot', () => {
  it('shows no lots while off, then the lots with the oldest expiry first once an admin turns it on', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const view = renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/warehouse' });
    await u.click(await screen.findByTestId('wh-tab-stock'));
    await screen.findByTestId('wh-stock-table');
    expect(screen.queryByTestId('wh-lots')).toBeNull();
    view.unmount();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/warehouse-lots' });
    await u.click(await screen.findByTestId('whlots-enabled'));
    await u.click(screen.getByTestId('whlots-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('whlots-dialog-reason'), 'Lots on for the test');
    await u.click(screen.getByTestId('whlots-dialog-submit'));
    await screen.findByTestId('whlots-in-force');
    const res = await api.get<{ enabled: boolean; items: { lot_no: string }[] }>('/warehouse/stock/lots');
    expect(res.enabled).toBe(true);
    expect(res.items.map((l) => l.lot_no)).toEqual(['L-OLD', 'L-NEW', 'L-NODATE']);
    const sug = await api.get<{ allocations: { lot_no: string; qty: number }[]; short: number }>('/warehouse/lots/suggest', { query: { item_id: 'x', qty: 12 } });
    expect(sug.allocations).toEqual([{ lot_no: 'L-OLD', expiry_date: expect.any(String), qty: 10 }, { lot_no: 'L-NEW', expiry_date: expect.any(String), qty: 2 }]);
    expect(sug.short).toBe(0);
  });
});
