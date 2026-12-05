import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** FT-06: inbound webhooks, Settings > Alerts > Inbound. Off by default; every change has a reason; the secret is shown once. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/inbound' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('inbound webhooks', () => {
  it('is off by default and turns on with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('inbound-state')).toHaveTextContent(/OFF|معطّل/);
    await u.click(screen.getByTestId('inbound-toggle'));
    await u.type(await screen.findByTestId('inbound-enabled-dialog-reason'), 'Owner approved inbound webhooks');
    await u.click(screen.getByTestId('inbound-enabled-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('inbound-state')).toHaveTextContent(/ON|مفعّل/));
  }, 30_000);

  it('adds a source with people, shows the secret once and archives it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('inbound-add'));
    await u.type(await screen.findByTestId('inbound-label'), 'Monitoring');
    await u.type(screen.getByTestId('inbound-people-search'), '10');
    await waitFor(() => expect(document.querySelectorAll('[data-testid^="inbound-people-opt-"]').length).toBeGreaterThan(0));
    await u.click(document.querySelector('[data-testid^="inbound-people-opt-"]') as HTMLElement);
    await u.type(screen.getByTestId('inbound-src-dialog-reason'), 'Test source');
    await u.click(screen.getByTestId('inbound-src-dialog-submit'));
    expect(await screen.findByTestId('inbound-secret-value')).toHaveTextContent('mock-secret');
    await u.click(screen.getByTestId('inbound-secret-close'));
    expect(screen.queryByTestId('inbound-secret-box')).toBeNull();
    const card = document.querySelector('[data-testid^="inbound-src-b"]') as HTMLElement;
    expect(card).toHaveTextContent('Monitoring');
    await u.click(card.querySelector('[data-testid^="inbound-archive-"]') as HTMLElement);
    await u.type(await screen.findByTestId('inbound-archive-dialog-reason'), 'Test cleanup');
    await u.click(screen.getByTestId('inbound-archive-dialog-submit'));
    await waitFor(() => expect(screen.getAllByText(/Archived|مؤرشف/).length).toBeGreaterThan(0));
  }, 40_000);

  it('the server refuses a source without people or a name, and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/integrations/inbound');
    const base = { label: 'X', recipients: ['00000000-0000-4000-8000-000000000001'], link_path: null, active: true, rotate_secret: false, reason: 'Test source' };
    expect(await errCode(api.post('/settings/integrations/inbound/sources', { body: { ...base, recipients: [] } }))).toBe('422:validation_failed');
    expect(await errCode(api.post('/settings/integrations/inbound/sources', { body: { ...base, label: ' ' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/integrations/inbound/enabled', { version: cur.version + 5, body: { enabled: true, reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });
});
