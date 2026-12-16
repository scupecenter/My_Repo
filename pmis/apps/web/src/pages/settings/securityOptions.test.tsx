import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Security, Scan and page policy (migration 1121, contract 0.15.1121): the scan and the page policy are on by default with full ClamAV settings, and an admin turns the scan off and back on with a reason and a step-up. */
const options = (opts = {}) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/options', ...opts });

describe('Settings, Scan and page policy', () => {
  it('shows the scan and policy on by default, full settings, saves off (notice appears) and back on', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    options();
    expect(await screen.findByTestId('page-security-options')).toBeInTheDocument();
    expect(screen.getByTestId('secopt-scan')).toBeChecked();
    expect(screen.getByTestId('secopt-csp')).toBeChecked();
    expect(screen.getByTestId('secopt-host')).toHaveValue('127.0.0.1');
    expect(screen.getByTestId('secopt-port')).toHaveValue(3310);
    expect(screen.getByTestId('secopt-unscanned-download')).toHaveValue('block');
    expect(screen.getByTestId('secopt-counts')).toBeInTheDocument();
    expect(screen.getByTestId('secopt-scan-now')).toBeEnabled();
    expect(screen.getByTestId('secopt-save')).toBeDisabled();
    expect(screen.queryByTestId('secopt-notice-malware_scan_off')).toBeNull();
    expect(screen.queryByTestId('secopt-notice-csp_report_only')).toBeNull();
    await u.click(screen.getByTestId('secopt-scan'));
    await u.click(screen.getByTestId('secopt-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('secopt-dialog-reason'), 'Turn the scan off');
    await u.click(screen.getByTestId('secopt-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('secopt-scan-in-force')).toBeNull());
    expect(await screen.findByTestId('secopt-csp-in-force')).toBeInTheDocument();
    expect(await screen.findByTestId('secopt-notice-malware_scan_off')).toBeInTheDocument();
    // turning it back on is as easy
    await u.click(screen.getByTestId('secopt-scan'));
    await u.click(screen.getByTestId('secopt-save'));
    await u.type(await screen.findByTestId('secopt-dialog-reason'), 'Back to the default');
    await u.click(screen.getByTestId('secopt-dialog-submit'));
    expect(await screen.findByTestId('secopt-scan-in-force')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('secopt-notice-malware_scan_off')).toBeNull());
  });
});
