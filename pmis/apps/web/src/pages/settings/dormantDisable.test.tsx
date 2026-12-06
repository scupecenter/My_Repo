import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Security, Dormant accounts (S-8 of the security review; migration 0909, contract 0.15.909): off by default; a System Admin turns it on with days, a reason
 * and a step-up; it shows in force; turning it off again is as easy. */
const page = (opts = {}) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/dormant', ...opts });

describe('Settings, Dormant accounts', () => {
  it('shows the switch off, turns it on with days and a reason after the step-up, shows it in force, and turns it off again', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-dormant-disable')).toBeInTheDocument();
    expect(screen.getByTestId('dormdisable-enabled')).not.toBeChecked();
    expect(screen.getByTestId('dormdisable-days')).toHaveValue(90);
    expect(screen.getByTestId('dormdisable-save')).toBeDisabled();
    await u.click(screen.getByTestId('dormdisable-enabled'));
    await u.clear(screen.getByTestId('dormdisable-days'));
    await u.type(screen.getByTestId('dormdisable-days'), '60');
    await u.click(screen.getByTestId('dormdisable-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('dormdisable-dialog-reason'), 'Security review');
    await u.click(screen.getByTestId('dormdisable-dialog-submit'));
    expect(await screen.findByTestId('dormdisable-in-force')).toBeInTheDocument();
    expect(screen.getByTestId('dormdisable-days')).toHaveValue(60);
    expect(screen.getByTestId('dormdisable-updated')).toHaveTextContent(/Last changed by/);
    // turning it off again is as easy
    await u.click(screen.getByTestId('dormdisable-enabled'));
    await u.click(screen.getByTestId('dormdisable-save'));
    await u.type(await screen.findByTestId('dormdisable-dialog-reason'), 'Back to off');
    await u.click(screen.getByTestId('dormdisable-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('dormdisable-in-force')).toBeNull());
  });

  it('rejects days outside 7 to 365 before any save', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-dormant-disable')).toBeInTheDocument();
    await u.clear(screen.getByTestId('dormdisable-days'));
    await u.type(screen.getByTestId('dormdisable-days'), '3');
    expect(await screen.findByTestId('dormdisable-days-err')).toBeInTheDocument();
    expect(screen.getByTestId('dormdisable-save')).toBeDisabled();
  });
});
