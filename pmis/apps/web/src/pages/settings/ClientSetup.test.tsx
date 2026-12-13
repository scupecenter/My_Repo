import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { ClientSetup } from '@/api/clientSetup';
import { renderApp, signIn } from '@/test/utils';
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
});
