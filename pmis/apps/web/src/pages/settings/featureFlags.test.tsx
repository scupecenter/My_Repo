import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { api, ApiError, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { meBody } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { flagNameKey } from './FeatureFlags';
import { SettingsRoutes } from './Settings';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';

/** Settings review item 25: Settings > Data > Feature flags. A list; interface features can be switched with a reason, every other flag is read only. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/flags' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('feature flags list', () => {
  it('lists the flags with their state, filters by state and text, and links to the owning screen', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('flags-table')).toBeInTheDocument();
    expect(screen.getByTestId('flag-state-comments.threads')).toHaveTextContent('On');
    expect(screen.getByTestId('flag-state-security.passkeys')).toHaveTextContent('Off');
    expect(screen.getByTestId('flag-open-expiry.radar')).toHaveAttribute('href', '/admin/settings/alerts/expiry');
    expect(screen.getByTestId('flag-open-ui.features.new_badge')).toHaveAttribute('href', '/admin/settings/screens/interface');
    await u.click(screen.getByTestId('flags-filter-off'));
    expect(screen.queryByTestId('flag-comments.threads')).toBeNull();
    expect(screen.getByTestId('flag-security.passkeys')).toBeInTheDocument();
    await u.click(screen.getByTestId('flags-filter-all'));
    await u.type(screen.getByTestId('flags-search'), 'passkeys');
    expect(screen.getAllByTestId(/^flag-security\./)).toHaveLength(1);
    await u.clear(screen.getByTestId('flags-search'));
    await u.type(screen.getByTestId('flags-search'), 'no such flag');
    expect(screen.getByTestId('flags-empty')).toBeInTheDocument();
  }, 30_000);

  it('uses plain buttons (no ARIA checkbox or switch role) and counts add up', async () => {
    await signIn('pm');
    open();
    await screen.findByTestId('flags-table');
    const page = screen.getByTestId('page-feature-flags');
    expect(within(page).queryByRole('checkbox')).toBeNull();
    expect(within(page).queryByRole('switch')).toBeNull();
    const r = await api.get<{ items: { enabled: boolean }[]; total: number; on: number; off: number }>('/settings/feature-flags');
    expect(r.total).toBe(r.items.length);
    expect(r.on + r.off).toBe(r.total);
    expect(screen.getByTestId('flags-counts')).toHaveTextContent(`${r.total} flags`);
  }, 30_000);

  it('an administrator switches an interface feature with a reason; a settings row has no switch and the server refuses it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('flags-table');
    expect(screen.queryByTestId('flag-switch-security.passkeys')).toBeNull();
    expect(screen.getByTestId('flag-state-ui.features.map')).toHaveTextContent('On');
    await u.click(screen.getByTestId('flag-switch-ui.features.map'));
    await u.click(screen.getByTestId('flag-dialog-submit')); // the reason is mandatory
    expect(screen.getByTestId('flag-state-ui.features.map')).toHaveTextContent('On');
    await u.type(screen.getByTestId('flag-dialog-reason'), 'Pilot is over');
    await u.click(screen.getByTestId('flag-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('flag-state-ui.features.map')).toHaveTextContent('Off'));
    // a settings row is refused before the version is even checked (not_editable), an unknown section is 404, the body is closed
    const v = (await api.get<{ version: number }>('/settings/feature-flags')).version;
    expect(await errCode(api.put('/settings/feature-flags/security.passkeys', { version: v, body: { enabled: true, reason: 'try' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/feature-flags/ui.features.no_such', { version: v, body: { enabled: true, reason: 'try' } }))).toBe('404:not_found');
    expect(await errCode(api.put('/settings/feature-flags/ui.features.map', { version: v, body: { enabled: true, reason: 'try', extra: 1 } }))).toBe('422:validation_failed');
  }, 30_000);

  it('shows the switch only when admin.settings edit is held together with the flag key (no dead switch)', async () => {
    await signIn('pm');
    const asDelegate = (grants: { module_key: string; action: string }[]) =>
      server.use(http.get(`${API_BASE}/me`, () => { const m = meBody(); return HttpResponse.json({ ...m, is_system_admin: false, effective: { ...m.effective, grants } }); }));
    // the flag key without the settings edit: the write would fail, so no switch shows
    asDelegate([{ module_key: 'admin.settings', action: 'view' }, { module_key: 'admin.feature_flags', action: 'edit' }]);
    const first = open();
    await screen.findByTestId('flags-table');
    expect(screen.queryByTestId('flag-switch-ui.features.map')).toBeNull();
    first.unmount();
    // both keys: the switch shows
    asDelegate([{ module_key: 'admin.settings', action: 'edit' }, { module_key: 'admin.feature_flags', action: 'edit' }]);
    open();
    expect(await screen.findByTestId('flag-switch-ui.features.map')).toBeInTheDocument();
  }, 30_000);

  it('is refused to a person who is not an administrator', async () => {
    await signIn('engineer');
    expect(await errCode(api.get('/settings/feature-flags'))).toBe('403:action_forbidden');
    expect(await errCode(api.put('/settings/feature-flags/ui.features.map', { version: 1, body: { enabled: false, reason: 'try it' } }))).toBe('403:action_forbidden');
  });

  it('every flag the screen names has an English and an Arabic label', () => {
    const keys = Object.keys((en as unknown as { featureFlags: { k: Record<string, string> } }).featureFlags.k);
    const arKeys = Object.keys((ar as unknown as { featureFlags: { k: Record<string, string> } }).featureFlags.k);
    expect(arKeys.sort()).toEqual(keys.sort());
    expect(flagNameKey('ui.features.new_badge')).toBe('featureFlags.k.ui_features_new_badge');
    expect(keys).toContain('ui_features_new_badge');
  });
});
