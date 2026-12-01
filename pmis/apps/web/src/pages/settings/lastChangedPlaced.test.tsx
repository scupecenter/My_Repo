import { cleanup, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** R12 placement: the "Last changed by" line sits under the notification policy and the mail kinds (the settings the audit read covers). */
const at = (section: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: `/admin/settings/alerts/${section}` });
afterEach(() => cleanup());

describe('last changed line on the Alerts screens', () => {
  it('shows under the notification policy', async () => {
    await signIn('pm');
    at('policy');
    expect(await screen.findByTestId('last-changed-notifications.policy')).toHaveTextContent('Layla Admin');
  });
  it('is quiet under the mail kinds when that setting was never changed', async () => {
    await signIn('pm');
    at('mail');
    expect(await screen.findByTestId('page-mail-kinds')).toBeInTheDocument();
    expect(screen.queryByTestId('last-changed-mail.notification_kinds')).toBeNull();
  });
});
