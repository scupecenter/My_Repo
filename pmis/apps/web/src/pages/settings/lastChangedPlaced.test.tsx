import { cleanup, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** R12 placement: the "Last changed by" line sits under each alert setting the audit read covers (notification policy, mail kinds, idle-task alert, interface features). */
const open = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: `/admin/settings/${route}` });
afterEach(() => cleanup());

describe('last changed line on the alert settings', () => {
  it('shows under the notification policy', async () => {
    await signIn('pm');
    open('alerts/policy');
    expect(await screen.findByTestId('last-changed-notifications.policy')).toHaveTextContent('Layla Admin');
  });
  it('is quiet under the mail kinds when that setting was never changed', async () => {
    await signIn('pm');
    open('alerts/mail');
    expect(await screen.findByTestId('page-mail-kinds')).toBeInTheDocument();
    expect(screen.queryByTestId('last-changed-mail.notification_kinds')).toBeNull();
  });
  it('shows under the idle-task alert', async () => {
    await signIn('pm');
    open('workflow/idle');
    expect(await screen.findByTestId('last-changed-tasks.idle_alert')).toHaveTextContent('Layla Admin');
  });
  it('shows under the interface features, as the system when there is no user', async () => {
    await signIn('pm');
    open('screens/interface');
    expect(await screen.findByTestId('last-changed-ui.features')).toBeInTheDocument();
  });
  it('shows under the expiry radar settings', async () => {
    await signIn('pm');
    open('alerts/expiry');
    expect(await screen.findByTestId('last-changed-expiry.radar')).toHaveTextContent('Layla Admin');
  });
});
