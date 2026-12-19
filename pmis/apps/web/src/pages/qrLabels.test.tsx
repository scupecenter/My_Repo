import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { scanTarget, registerRecordLink, warehouseItemLink } from '@/components/QrLabels';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';
import { SettingsRoutes } from './settings/Settings';

/** ENG-5: printable QR labels for warehouse items and register records, and scan-to-open. A draft: off by default. */
const stepUpDone = () => api.post('/__mock/step-up');
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
afterEach(() => cleanup());

describe('scan target', () => {
  it('opens a code of this application and treats anything else as a search word', () => {
    expect(scanTarget(`${window.location.origin}/registers/tools_equipment/records/abc?x=1`)).toEqual({ path: '/registers/tools_equipment/records/abc?x=1' });
    expect(scanTarget('https://other.example/sites/1')).toEqual({ text: 'https://other.example/sites/1' });
    expect(scanTarget('  ANT-900 ')).toEqual({ text: 'ANT-900' });
    expect(registerRecordLink('tools_equipment', 'a b', 'https://x.test')).toBe('https://x.test/registers/tools_equipment/records/a%20b');
    expect(warehouseItemLink('A/1', 'https://x.test')).toBe('https://x.test/warehouse?q=A%2F1');
  });
});

describe('QR labels setting (off by default)', () => {
  it('is off until an admin switches it on with step-up, a reason and the version', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; version: number; register_keys: string[] }>('/settings/qr-labels');
    expect(cur).toMatchObject({ enabled: false, register_keys: ['tools_equipment'] });
    expect(await api.get('/qr-labels')).toMatchObject({ enabled: false });
    const body = { enabled: true, register_keys: ['tools_equipment'], warehouse_items: true, show_names: true, size: 'large', reason: 'Label the tools' };
    expect(await errCode(api.put('/settings/qr-labels', { version: cur.version, body }))).toBe('401:step_up_required');
    await stepUpDone();
    expect(await errCode(api.put('/settings/qr-labels', { version: cur.version, body: { ...body, size: 'huge' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/qr-labels', { version: cur.version + 5, body }))).toBe('412:precondition_failed');
    await api.put('/settings/qr-labels', { version: cur.version, body });
    expect(await api.get('/qr-labels')).toMatchObject({ enabled: true, size: 'large' });
  });

  it('shows the Settings screen', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/qr-labels' });
    expect(await screen.findByTestId('page-qr-labels')).toBeInTheDocument();
    expect(screen.getByTestId('qr-labels-save')).toBeDisabled();
  });
});

describe('warehouse item label', () => {
  it('shows the label button on the item row once the setting is on, and opens the sheet with the item address', async () => {
    await signIn('pm');
    const cur = await api.get<{ enabled: boolean; version: number }>('/settings/qr-labels');
    await stepUpDone();
    if (!cur.enabled) await api.put('/settings/qr-labels', { version: cur.version, body: { enabled: true, register_keys: ['tools_equipment'], warehouse_items: true, show_names: true, size: 'medium', reason: 'Label the items' } });
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    const row = await screen.findByTestId('wh-item-ANT-900');
    const btn = await within(row).findByTestId('wh-qr-ANT-900-open');
    expect(btn).toHaveAttribute('aria-label');
    await u.click(btn);
    const sheet = await screen.findByTestId('wh-qr-ANT-900-sheet');
    expect(within(sheet).getByTestId('wh-qr-ANT-900-code')).toHaveTextContent('ANT-900');
    expect(within(sheet).getByTestId('wh-qr-ANT-900-url')).toHaveTextContent('/warehouse?q=ANT-900');
  });
});
