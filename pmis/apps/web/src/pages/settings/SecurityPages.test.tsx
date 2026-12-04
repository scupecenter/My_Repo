import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Security, Pages access (N-050, migration 0893, contract 0.15.893): no role is allowed by default; a System Admin allows one with a reason and a step-up; a blocked role sees no Security tab. */
const pages = (opts = {}) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/pages', ...opts });

describe('Settings, Security pages access', () => {
  it('lists the roles with none allowed, allows one with a reason after the step-up, and removes it again', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    pages();
    expect(await screen.findByTestId('page-security-pages')).toBeInTheDocument();
    expect(screen.getByTestId('secpages-role-PM')).not.toBeChecked();
    expect(screen.getByTestId('secpages-role-MGMT')).not.toBeChecked();
    expect(screen.getByTestId('secpages-save')).toBeDisabled();
    await u.click(screen.getByTestId('secpages-role-PM'));
    await u.click(screen.getByTestId('secpages-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('secpages-dialog-reason'), 'Allow project managers');
    await u.click(screen.getByTestId('secpages-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('secpages-role-PM')).toBeChecked());
    expect(screen.getByTestId('secpages-updated')).toHaveTextContent(/Last changed by/);
    await u.click(screen.getByTestId('secpages-role-PM'));
    await u.click(screen.getByTestId('secpages-save'));
    await u.type(await screen.findByTestId('secpages-dialog-reason'), 'Back to nobody');
    await u.click(screen.getByTestId('secpages-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('secpages-role-PM')).not.toBeChecked());
  });

  it('hides the Security tab and blocks a direct address when may_view is false (N-050)', async () => {
    server.use(http.get(`${API_BASE}/settings/security-pages-access`, () => HttpResponse.json({ may_view: false })));
    await signIn('pm');
    pages();
    expect(await screen.findByTestId('security-blocked')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-tab-security')).toBeNull();
    expect(screen.queryByTestId('page-security-pages')).toBeNull();
  });

  it('shows the Security tab when may_view is true', async () => {
    await signIn('pm');
    pages();
    expect(await screen.findByTestId('page-security-pages')).toBeInTheDocument();
    expect(screen.getByTestId('settings-tab-security')).toBeInTheDocument();
    expect(screen.queryByTestId('security-blocked')).toBeNull();
  });
});
