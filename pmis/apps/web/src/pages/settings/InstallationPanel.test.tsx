import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > Installation (SET-PROP-6): the environment-owned values, read-only, System Admin only. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/installation' });

describe('Settings > Data > Installation', () => {
  it('shows the installation values to a System Admin and offers no write action', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('installation-server-version')).toHaveTextContent('0.15.97');
    expect(screen.getByTestId('installation-listen')).toHaveTextContent('127.0.0.1:3000');
    expect(screen.getByTestId('installation-storage')).toBeInTheDocument();
    expect(screen.getByTestId('installation-scan')).toBeInTheDocument();
    expect(screen.getByTestId('installation-mail')).toBeInTheDocument();
    expect(screen.getByTestId('installation-web-push')).toBeInTheDocument();
    expect(screen.queryByTestId('lp-save')).not.toBeInTheDocument();
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-installation')).toBeInTheDocument();
  });

  it('never shows the values to a non-admin (the section is admin-only and the API refuses)', async () => {
    await signIn('engineer');
    page();
    await screen.findByTestId('page-settings');
    expect(screen.queryByTestId('page-installation')).not.toBeInTheDocument();
    expect(screen.queryByTestId('installation-server-version')).not.toBeInTheDocument();
  });
});
