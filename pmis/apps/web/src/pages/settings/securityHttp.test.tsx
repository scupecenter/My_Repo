import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Security, Headers, CORS and production guard (SEC27-05..08, migration 202701020101): safe defaults, empty CORS, unified log preview, an admin saves an exact origin and the guard notice appears when the guard is turned off. */
const page = (opts = {}) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/http', ...opts });

describe('Settings, Headers, CORS and production guard', () => {
  it('shows safe defaults and the unified log, saves an exact CORS origin, then flags the guard off', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-security-http')).toBeInTheDocument();
    expect(screen.getByTestId('sechttp-origins')).toHaveValue('');
    expect(screen.getByTestId('sechttp-coop')).toHaveValue('same-origin');
    expect(screen.getByTestId('sechttp-coep')).toHaveValue('credentialless');
    expect(screen.getByTestId('sechttp-corp')).toHaveValue('same-origin');
    expect(screen.getByTestId('sechttp-guard')).toBeChecked();
    expect(screen.getByTestId('sechttp-log-source')).toHaveValue('all');
    expect(await screen.findAllByTestId('sechttp-log-row')).not.toHaveLength(0);
    expect(screen.getByTestId('sechttp-save')).toBeDisabled();
    await u.type(screen.getByTestId('sechttp-origins'), 'https://partner.example');
    await u.click(screen.getByTestId('sechttp-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('sechttp-dialog-reason'), 'Allow the partner origin');
    await u.click(screen.getByTestId('sechttp-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('sechttp-save')).toBeDisabled());
    expect(screen.getByTestId('sechttp-source')).toHaveTextContent(/Saved on this screen|محفوظة/);
    await u.click(screen.getByTestId('sechttp-guard'));
    await u.click(screen.getByTestId('sechttp-save'));
    await u.type(await screen.findByTestId('sechttp-dialog-reason'), 'Guard off for the test');
    await u.click(screen.getByTestId('sechttp-dialog-submit'));
    expect(await screen.findByTestId('sechttp-notice-production_guard_off')).toBeInTheDocument();
  });
});
