import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { ClientSetup, SystemFooter } from '@/api/clientSetup';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { SettingsRoutes } from './Settings';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

/** Settings > Client Setup (migration 10860): client branding and the trial period, off by default, saved with a reason and a step-up. */
describe('Client Setup', () => {
  it('is the first Settings tab with branding and trial sections for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/client-setup' });
    expect(await screen.findByTestId('settings-tab-client-setup')).toHaveTextContent('Client Setup');
    expect(await screen.findByTestId('settings-section-client-setup-branding')).toBeInTheDocument();
    expect(screen.getByTestId('settings-section-client-setup-trial')).toBeInTheDocument();
    expect(screen.getByTestId('settings-section-client-setup-footer')).toBeInTheDocument();
    expect(await screen.findByTestId('client-branding')).toBeInTheDocument();
  });

  it('a System Admin turns client branding on with a reason; the public read then serves the fingerprint', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/client-setup/branding' });
    await screen.findByTestId('client-branding');
    await u.click(screen.getByTestId('client-branding-enabled'));
    await u.type(screen.getByTestId('client-branding-name'), 'Acme Telecom');
    await u.click(screen.getByTestId('client-branding-save'));
    await u.type(await screen.findByTestId('client-branding-dialog-reason'), 'Client installation 2026-12-12');
    await u.click(screen.getByTestId('client-branding-dialog-submit'));
    await waitFor(async () => expect((await api.get<ClientSetup>('/settings/client-setup')).branding.enabled).toBe(true));
    expect(await api.get('/ui/public/client-branding')).toMatchObject({ enabled: true, client_name: 'Acme Telecom' });
    const now = await api.get<ClientSetup>('/settings/client-setup');
    await api.put('/settings/client-setup/branding', { version: now.branding.version, body: { ...now.branding, logo: undefined, updated_at: undefined, updated_by: undefined, version: undefined, enabled: false, reason: 'Client installation 2026-12-12' } });
  });

  it('a System Admin sets the client font and default theme, then resets to the built-in default (12612)', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/client-setup/branding' });
    await screen.findByTestId('client-branding');
    await u.click(screen.getByTestId('client-branding-enabled'));
    await u.type(screen.getByTestId('client-branding-name'), 'Acme Telecom');
    await pickSelect(u, screen.getByTestId('client-branding-font'), 'arabic_first');
    await pickSelect(u, screen.getByTestId('client-branding-theme'), 'dark');
    await u.click(screen.getByTestId('client-branding-save'));
    await u.type(await screen.findByTestId('client-branding-dialog-reason'), 'Client installation 2026-12-22');
    await u.click(screen.getByTestId('client-branding-dialog-submit'));
    await waitFor(async () => expect((await api.get<ClientSetup>('/settings/client-setup')).branding).toMatchObject({ enabled: true, font_family: 'arabic_first', default_theme: 'dark' }));
    expect(await api.get('/ui/public/client-branding')).toMatchObject({ font_family: 'arabic_first', default_theme: 'dark' });
    // Reset fills the built-in defaults; saving them (with a reason) turns the fingerprint off again.
    await waitFor(() => expect(screen.getByTestId('client-branding-reset')).not.toBeDisabled());
    await u.click(screen.getByTestId('client-branding-reset'));
    expect(screen.getByTestId('client-branding-enabled')).not.toBeChecked();
    expect(screen.getByTestId('client-branding-font')).toHaveValue('default');
    expect(screen.getByTestId('client-branding-theme')).toHaveValue('user');
    await u.click(screen.getByTestId('client-branding-save'));
    await u.type(await screen.findByTestId('client-branding-dialog-reason'), 'Reset to default 2026-12-22');
    await u.click(screen.getByTestId('client-branding-dialog-submit'));
    await waitFor(async () => expect((await api.get<ClientSetup>('/settings/client-setup')).branding).toMatchObject({ enabled: false, client_name: '', font_family: 'default', default_theme: 'user' }));
  });

  it('a System Admin starts the trial; the status reads active with days left', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/client-setup/trial' });
    await screen.findByTestId('client-trial');
    await u.click(screen.getByTestId('client-trial-enabled'));
    await u.click(screen.getByTestId('client-trial-save'));
    await u.type(await screen.findByTestId('client-trial-dialog-reason'), 'Client installation 2026-12-12');
    await u.click(screen.getByTestId('client-trial-dialog-submit'));
    await waitFor(async () => expect((await api.get<ClientSetup>('/settings/client-setup')).trial.status).toBe('active'));
    const now = await api.get<ClientSetup>('/settings/client-setup');
    expect(now.trial.days_remaining).toBeGreaterThan(0);
    const { version, ...input } = now.trial;
    const omit = input as Record<string, unknown>; delete omit.ends_at; delete omit.days_remaining; delete omit.status; delete omit.updated_at; delete omit.updated_by;
    await api.put('/settings/client-setup/trial', { version, body: { ...input, enabled: false, reason: 'Client installation 2026-12-12' } });
  });
  it('a System Admin edits footer text and entity; Sham and year cannot be sent as settings', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/client-setup/footer' });
    expect(await screen.findByTestId('system-footer-settings')).toBeInTheDocument();
    expect(screen.getByTestId('system-footer-fixed-preview')).toHaveTextContent(`© ${new Date().getFullYear()} Sham`);
    expect(screen.queryByTestId('system-footer-identifier')).toBeNull();
    expect(screen.queryByTestId('system-footer-year')).toBeNull();
    await u.type(screen.getByTestId('system-footer-entity-en'), 'Example Telecom');
    await u.click(screen.getByTestId('system-footer-save'));
    await u.type(await screen.findByTestId('system-footer-dialog-reason'), 'Standard footer 2026-12-15');
    await u.click(screen.getByTestId('system-footer-dialog-submit'));
    await waitFor(async () => expect((await api.get<SystemFooter>('/settings/client-setup/footer')).responsible_entity_en).toBe('Example Telecom'));
    const now = await api.get<SystemFooter>('/settings/client-setup/footer');
    const { identifier, year, system_version, updated_at, updated_by, can_edit, version, ...input } = now;
    expect(identifier).toBe('Sham'); expect(year).toBe(new Date().getFullYear()); expect(system_version).toBe('0.15.12230');
    expect(can_edit).toBe(true); expect(updated_at).toBeTruthy(); expect(updated_by === null || typeof updated_by === 'object' || typeof updated_by === 'string').toBe(true);
    await expect(api.put('/settings/client-setup/footer', { version, body: { ...input, identifier: 'Other', year: 2000, reason: 'Standard footer 2026-12-15' } })).rejects.toBeTruthy();
    await api.put('/settings/client-setup/footer', { version, body: { ...input, responsible_entity_en: '', reason: 'Standard footer 2026-12-15' } });
  });
});
