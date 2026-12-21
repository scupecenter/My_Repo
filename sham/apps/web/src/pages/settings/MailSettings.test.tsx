import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { MailAccountSettings, MailModuleSettings } from './MailSettings';

/** M5 (migration 2200): Settings → Mail: the admin flips the module with a reason; the owner connects a mailbox with a sync window. */
describe('Mail settings', () => {
  it('turns the module off with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/m" element={<MailModuleSettings />} /></Routes>, { route: '/m' });
    expect((await screen.findByTestId('mail-module-state')).textContent).toContain('on');
    await u.type(screen.getByTestId('mail-module-reason'), 'Pause mail for the migration');
    await u.click(screen.getByTestId('mail-module-toggle'));
    await waitFor(() => expect(screen.getByTestId('mail-module-state').textContent).toContain('off'));
  });

  it('connects a mailbox and shows it', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    // the module switch is shared mock state: the toggle test above may have turned the section off
    const m = await api.get<{ enabled: boolean; version: number }>('/mailbox/module');
    if (!m.enabled) await api.put('/mailbox/module', { body: { enabled: true, reason: 'Re-enable for the connect test' }, version: m.version });
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/a" element={<MailAccountSettings />} /></Routes>, { route: '/a' });
    expect(await screen.findByTestId('mail-account-current')).toHaveTextContent('demo.user01@example.com');
    await u.clear(screen.getByTestId('mail-address'));
    await u.type(screen.getByTestId('mail-address'), 'new.user@example.com');
    await u.type(screen.getByTestId('mail-tenant'), 'tenant-1');
    await u.type(screen.getByTestId('mail-client'), 'client-1');
    await u.type(screen.getByTestId('mail-secret'), 'refresh-token-1');
    await u.clear(screen.getByTestId('mail-sync-window'));
    await u.type(screen.getByTestId('mail-sync-window'), '14');
    await u.click(screen.getByTestId('mail-connect-submit'));
    await waitFor(() => expect(screen.getByTestId('mail-account-current')).toHaveTextContent('new.user@example.com'));
  });
});
