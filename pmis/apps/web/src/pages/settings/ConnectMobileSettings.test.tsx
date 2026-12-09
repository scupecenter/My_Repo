import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Connect Mobile (9732): the store-prep switch of Settings > Connect > Mobile, off by default. */
describe('Connect Mobile settings', () => {
  it('shows the four switches, off or on by their defaults, and saves with a reason', async () => {
    const user = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>,
      { route: '/admin/settings/connect/mobile' });
    expect(await screen.findByTestId('page-connect-mobile-settings')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-enabled')).not.toBeChecked();
    expect(screen.getByTestId('cmset-prompt')).toBeChecked();
    expect(screen.getByTestId('cmset-android')).toBeChecked();
    expect(screen.getByTestId('cmset-ios')).toBeChecked();
    await user.click(screen.getByTestId('cmset-enabled'));
    expect(screen.getByTestId('cmset-save')).toBeEnabled();
    await user.click(screen.getByTestId('cmset-save'));
    const dialog = await screen.findByTestId('cmset-dialog');
    expect(dialog).toBeInTheDocument();
    await user.type(screen.getByTestId('cmset-dialog-reason'), 'Prepare the store entry');
    await user.click(screen.getByTestId('cmset-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('cmset-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('cmset-enabled')).toBeChecked();
    expect(screen.getByTestId('cmset-updated')).not.toHaveTextContent('Never changed');
  });

  it('read-only for a caller without the admin.settings right', async () => {
    await signIn('engineer');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>,
      { route: '/admin/settings/connect/mobile' });
    expect(await screen.findByTestId('page-connect-mobile-settings')).toBeInTheDocument();
    expect(screen.getByTestId('cmset-enabled')).toBeDisabled();
    expect(screen.getByTestId('cmset-readonly')).toBeInTheDocument();
  });
});
