import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Security, Scan and page policy (migration 1370, contract 0.15.1370): both options are off, an admin notice says so, and an admin turns one on with a reason and a step-up. */
const options = (opts = {}) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/options', ...opts });

describe('Settings, Scan and page policy', () => {
  it('shows both options off with the administrator notice, saves one, and the notice shrinks', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    options();
    expect(await screen.findByTestId('page-security-options')).toBeInTheDocument();
    expect(screen.getByTestId('secopt-scan')).not.toBeChecked();
    expect(screen.getByTestId('secopt-csp')).not.toBeChecked();
    expect(screen.getByTestId('secopt-save')).toBeDisabled();
    expect(await screen.findByTestId('secopt-notice-malware_scan_off')).toBeInTheDocument();
    expect(screen.getByTestId('secopt-notice-csp_report_only')).toBeInTheDocument();
    await u.click(screen.getByTestId('secopt-scan'));
    await u.click(screen.getByTestId('secopt-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('secopt-dialog-reason'), 'Owner decision 2026-11-30');
    await u.click(screen.getByTestId('secopt-dialog-submit'));
    expect(await screen.findByTestId('secopt-scan-in-force')).toBeInTheDocument();
    expect(screen.queryByTestId('secopt-csp-in-force')).toBeNull();
    await waitFor(() => expect(screen.queryByTestId('secopt-notice-malware_scan_off')).toBeNull());
    expect(screen.getByTestId('secopt-notice-csp_report_only')).toBeInTheDocument();
    // turning it off again is as easy
    await u.click(screen.getByTestId('secopt-scan'));
    await u.click(screen.getByTestId('secopt-save'));
    await u.type(await screen.findByTestId('secopt-dialog-reason'), 'Back to the default');
    await u.click(screen.getByTestId('secopt-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('secopt-scan-in-force')).toBeNull());
    expect(await screen.findByTestId('secopt-notice-malware_scan_off')).toBeInTheDocument();
  });
});
