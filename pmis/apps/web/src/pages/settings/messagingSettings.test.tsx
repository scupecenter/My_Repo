import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Connect > Messaging, retention period (GAP-7, migration 8065, contract 0.15.9860): the period shows its default
 * and an admin changes it; attachments follow it and nothing is deleted automatically. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/connect/messaging' });

describe('Settings, Connect, Messaging retention (GAP-7)', () => {
  it('shows the default period and an admin changes it with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-messaging-settings')).toBeInTheDocument();
    const days = screen.getByTestId('mset-retention-days');
    expect(days).toHaveValue(365);
    expect(days).toBeDisabled(); // the master switch is off
    await u.click(screen.getByTestId('mset-enabled'));
    await u.click(days);
    await u.keyboard('{Control>}a{/Control}180');
    await u.click(screen.getByTestId('mset-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('mset-dialog-reason'), 'Set the retention period');
    await u.click(screen.getByTestId('mset-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('mset-retention-days')).toHaveValue(180));
  });
});
