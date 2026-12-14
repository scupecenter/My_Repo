import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ContractLifecycleSettings } from './ContractLifecycleSettings';

/** Construction pack (0.15.9927) and site ESG / asset lifecycle (0.15.10948): the settings sections
 *  are off by default and save with a reason. */
describe('construction pack settings', () => {
  it('starts off with the shipped defaults and can be activated', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/screens/contract-lifecycle" element={<ContractLifecycleSettings />} /></Routes>,
      { route: '/admin/settings/screens/contract-lifecycle' });
    const enabled = await screen.findByTestId('construction-enabled');
    expect(enabled).not.toBeChecked();
    expect(screen.getByTestId('construction-eot_notice_days')).toHaveValue(28);
    expect(screen.getByTestId('construction-final_account_days')).toHaveValue(90);
    expect(screen.getByTestId('construction-save')).toBeDisabled();
    await u.click(enabled);
    await u.click(screen.getByTestId('construction-save'));
    await u.type(await screen.findByTestId('construction-dialog-reason'), 'activate the construction pack');
    await u.click(screen.getByTestId('construction-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('construction-enabled')).toBeChecked());
    await waitFor(() => expect(screen.getByTestId('construction-save')).toBeDisabled());
  });
  it('site ESG / asset section starts off with the shipped defaults and can be activated', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/screens/contract-lifecycle" element={<ContractLifecycleSettings />} /></Routes>,
      { route: '/admin/settings/screens/contract-lifecycle' });
    const enabled = await screen.findByTestId('esg-enabled');
    expect(enabled).not.toBeChecked();
    expect(screen.getByTestId('esg-esg_target_score')).toHaveValue(70);
    expect(screen.getByTestId('esg-warranty_alert_days')).toHaveValue(60);
    expect(screen.getByTestId('esg-save')).toBeDisabled();
    await u.click(enabled);
    await u.click(screen.getByTestId('esg-save'));
    await u.type(await screen.findByTestId('esg-dialog-reason'), 'activate site ESG and assets');
    await u.click(screen.getByTestId('esg-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('esg-enabled')).toBeChecked());
    await waitFor(() => expect(screen.getByTestId('esg-save')).toBeDisabled());
  });
});
