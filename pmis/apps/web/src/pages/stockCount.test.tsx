import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';
import { Warehouse } from './Warehouse';

/** WH-1: warehouse stock count; the variance posts as an ordinary adjustment. A draft: off by default. */
const stepUpDone = () => api.post('/__mock/step-up');
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const switchOn = async () => {
  const cur = await api.get<{ enabled: boolean; version: number }>('/settings/warehouse-stock-count');
  await stepUpDone();
  if (!cur.enabled) await api.put('/settings/warehouse-stock-count', { version: cur.version, body: { enabled: true, reason: 'Switch on the stock count' } });
};

describe('stock count setting (off by default)', () => {
  it('is off until an admin switches it on with step-up, a reason and the version', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; version: number }>('/settings/warehouse-stock-count');
    expect(cur).toMatchObject({ enabled: false });
    expect(await api.get('/warehouse/stock-count-settings')).toMatchObject({ enabled: false });
    expect(await errCode(api.put('/settings/warehouse-stock-count', { version: cur.version, body: { enabled: true, reason: 'Switch on the stock count' } }))).toBe('401:step_up_required');
    await stepUpDone();
    expect(await errCode(api.put('/settings/warehouse-stock-count', { version: cur.version, body: { enabled: true, reason: 'no' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/warehouse-stock-count', { version: cur.version + 5, body: { enabled: true, reason: 'Switch on the stock count' } }))).toBe('412:precondition_failed');
    await api.put('/settings/warehouse-stock-count', { version: cur.version, body: { enabled: true, reason: 'Switch on the stock count' } });
    expect(await api.get('/warehouse/stock-count-settings')).toMatchObject({ enabled: true });
  });

  it('shows the Settings screen', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/stock-count' });
    expect(await screen.findByTestId('page-stock-count')).toBeInTheDocument();
    expect(screen.getByTestId('stock-count-save')).toBeDisabled();
  });
});

describe('the count sheet', () => {
  it('posts only the lines that differ, as one adjustment with a reason', async () => {
    await signIn('pm');
    await switchOn();
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    await u.click(await screen.findByTestId('wh-tab-stock'));
    const open = await screen.findByTestId('wh-count');
    expect(open).toHaveAttribute('aria-label');
    await u.click(open);
    const sheet = await screen.findByTestId('wh-count-sheet');
    await u.type(within(sheet).getByTestId('wh-count-search'), 'ANT');
    await u.click(await within(sheet).findByTestId('wh-count-add-ANT-900'));
    expect(within(sheet).getByTestId('wh-count-system-ANT-900')).toHaveTextContent('40');
    const input = within(sheet).getByTestId('wh-count-input-ANT-900');
    await u.clear(input);
    await u.type(input, '35');
    expect(within(sheet).getByTestId('wh-count-var-ANT-900')).toHaveTextContent('-5');
    expect(within(sheet).getByTestId('wh-count-submit')).toBeDisabled(); // the reason is still missing
    await u.type(within(sheet).getByTestId('wh-count-reason'), 'Monthly count');
    await u.click(within(sheet).getByTestId('wh-count-submit'));
    expect(await within(sheet).findByTestId('wh-count-done')).toHaveTextContent(/ADJ-2026-/);
    const mvs = await api.get<{ items: { doc_no: string; kind: string; status: string; lines: { item_code: string; qty: number }[] }[] }>('/warehouse/movements', { query: { kind: 'adjustment' } });
    expect(mvs.items[0]).toMatchObject({ kind: 'adjustment', status: 'pending', lines: [{ item_code: 'ANT-900', qty: -5 }] });
  });

  it('shows no count button while the switch is off', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; version: number }>('/settings/warehouse-stock-count');
    await stepUpDone();
    if (cur.enabled) await api.put('/settings/warehouse-stock-count', { version: cur.version, body: { enabled: false, reason: 'Switch it off again' } });
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    await userEvent.setup().click(await screen.findByTestId('wh-tab-stock'));
    await screen.findByTestId('wh-stock-table');
    expect(screen.queryByTestId('wh-count')).not.toBeInTheDocument();
  });
});
