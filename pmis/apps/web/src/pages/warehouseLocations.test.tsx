import { fireEvent, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Migration 3490: aisle, rack and bin locations below a store, switched on in Settings, off by default. */
const open = (locale: 'en' | 'ar' = 'en') =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/warehouse-locations', locale });
const setting = (enabled: boolean) => http.get(`${API_BASE}/settings/warehouse-locations`, () => HttpResponse.json({ enabled, version: enabled ? 1 : 0, updated_at: null, updated_by: null }));

describe('Settings > Registers > Warehouse locations', () => {
  it('shows the setting off and opens the reason dialog to turn it on', async () => {
    server.use(setting(false));
    await signIn('pm');
    open();
    expect(await screen.findByTestId('wh-loc-state')).toHaveTextContent('OFF');
    expect(screen.queryByTestId('wh-loc-list')).toBeNull();
    fireEvent.click(screen.getByTestId('wh-loc-change'));
    expect(await screen.findByTestId('wh-loc-dialog')).toBeInTheDocument();
  });
  it('shows the list section when on', async () => {
    server.use(setting(true));
    await signIn('pm');
    open();
    expect(await screen.findByTestId('wh-loc-list')).toBeInTheDocument();
  });
  it('renders in Arabic', async () => {
    server.use(setting(true));
    await signIn('pm');
    open('ar');
    expect(await screen.findByText('المواقع مفعّلة.')).toBeInTheDocument();
  });
});
