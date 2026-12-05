import { fireEvent, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';
import { Warehouse } from './Warehouse';

/** Migration 3520: cycle counting, switched on in Settings, off by default. */
const cfg = (enabled: boolean) => ({ enabled, freeze: false, require_reason: false, version: enabled ? 1 : 0, updated_at: null, updated_by: null });
const sheet = { id: '11111111-1111-4111-8111-111111111111', doc_no: 'CC-00001', status: 'open', freeze: true, version: 1, created_at: '2026-12-02T10:00:00Z', lines: [
  { item_id: '22222222-2222-4222-8222-222222222222', item_code: 'ITM-1', item_name: 'Cable', unit: 'pcs', snapshot_qty: 10, book_qty: null, counted_qty: null, variance: null }] };

describe('Settings > Registers > Cycle counting', () => {
  it('shows each switch off and opens the reason dialog', async () => {
    server.use(http.get(`${API_BASE}/settings/warehouse-counts`, () => HttpResponse.json(cfg(false))));
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/warehouse-counts' });
    expect(await screen.findByTestId('wh-counts-state-enabled')).toHaveTextContent('OFF');
    fireEvent.click(screen.getByTestId('wh-counts-change-freeze'));
    expect(await screen.findByTestId('wh-counts-dialog')).toBeInTheDocument();
  });
});

describe('Warehouse > Counts', () => {
  it('has no Counts tab while the setting is off', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    expect(await screen.findByTestId('wh-tab-gaps')).toBeInTheDocument();
    expect(screen.queryByTestId('wh-tab-counts')).toBeNull();
  });
  it('lists sheets, shows the live variance while typing a counted quantity', async () => {
    server.use(
      http.get(`${API_BASE}/warehouse/counts`, () => HttpResponse.json({ settings: cfg(true), items: [{ id: sheet.id, doc_no: 'CC-00001', status: 'open', freeze: true, lines: 1, counted: 0, created_at: sheet.created_at, version: 1 }] })),
      http.get(`${API_BASE}/warehouse/counts/${sheet.id}`, () => HttpResponse.json(sheet)),
    );
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse?tab=counts' });
    fireEvent.click(await screen.findByTestId('wh-count-CC-00001'));
    const qty = await screen.findByTestId('wh-count-qty-ITM-1');
    fireEvent.change(qty, { target: { value: '8' } });
    expect(screen.getByTestId('wh-count-var-ITM-1')).toHaveTextContent('-2');
  });
});
