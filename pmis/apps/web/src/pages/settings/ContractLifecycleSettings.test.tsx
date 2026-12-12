import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ContractLifecycleSettings } from './ContractLifecycleSettings';

/** Construction pack (0.15.9927): the settings section is off by default and saves with a reason. */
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
});
