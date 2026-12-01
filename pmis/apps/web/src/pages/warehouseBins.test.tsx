import { fireEvent, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

/** Item 10 (migration 1447): bin or shelf per item per store, switched on in Settings, off by default. */
const open = (locale: 'en' | 'ar' = 'en') =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/warehouse-bins', locale });
const setting = (enabled: boolean) => http.get(`${API_BASE}/settings/warehouse-bins`, () => HttpResponse.json({ enabled, version: enabled ? 1 : 0, updated_at: null, updated_by: null }));

describe('Settings > Registers > Warehouse bins', () => {
  it('shows the setting off and opens the reason dialog to turn it on', async () => {
    server.use(setting(false));
    await signIn('pm');
    open();
    expect(await screen.findByTestId('wh-bins-state')).toHaveTextContent('OFF');
    fireEvent.click(screen.getByTestId('wh-bins-change'));
    expect(await screen.findByTestId('wh-bins-dialog')).toBeInTheDocument();
  });
  it('renders in Arabic', async () => {
    server.use(setting(true));
    await signIn('pm');
    open('ar');
    expect(await screen.findByText('الرفوف مفعّلة.')).toBeInTheDocument();
  });
});
