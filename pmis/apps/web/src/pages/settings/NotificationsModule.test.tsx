import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { api } from '@/api/client';
import { SettingsRoutes } from './Settings';

/** ENG-24 (3030): the unified notifications switch on Settings > Notifications. Off by default; a System Admin turns
 * it on with a reason (If-Match and the step-up are checked too); a non-admin reads the state without the edit button. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/policy' });

describe('Settings > Notifications > unified module (ENG-24)', () => {
  it('is off by default and the admin turns it on with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up'); // the switch is step-up guarded
    page();
    const mod = await screen.findByTestId('npm-module');
    expect(within(mod).getByTestId('npm-state')).toHaveTextContent(/OFF/);
    const u = userEvent.setup();
    await u.click(within(mod).getByTestId('npm-edit'));
    const panel = await screen.findByTestId('npm-panel');
    await u.click(within(panel).getByTestId('npm-enabled'));
    await u.click(within(panel).getByTestId('npm-panel-submit'));
    expect(await within(panel).findByTestId('npm-panel-reason-error')).toBeInTheDocument();
    await u.type(within(panel).getByTestId('npm-panel-reason'), 'unify notifications');
    await u.click(within(panel).getByTestId('npm-panel-submit'));
    expect(await screen.findByTestId('npm-state')).toHaveTextContent(/ON/);
    expect(screen.queryByTestId('npm-panel')).not.toBeInTheDocument();
  });
});
