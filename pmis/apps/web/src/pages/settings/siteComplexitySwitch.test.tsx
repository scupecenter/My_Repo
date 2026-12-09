import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Contract 0.15.4682 (DAY1-16): the site-complexity weighting switch in Settings > Dashboard, with its own reason and audit. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/dashboard' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('site-complexity weighting switch', () => {
  it('shows the default on, saves off with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const sw = await screen.findByTestId('site-complexity-enabled');
    expect(sw).toBeChecked();
    expect(screen.getByTestId('site-complexity-save')).toBeDisabled();
    await u.click(sw);
    expect(screen.getByTestId('site-complexity-save')).toBeEnabled();
    await u.click(screen.getByTestId('site-complexity-save'));
    await u.type(await screen.findByTestId('site-complexity-dialog-reason'), 'Owner asked for the old plain figures');
    await u.click(screen.getByTestId('site-complexity-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('site-complexity-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('site-complexity-enabled')).not.toBeChecked();
  }, 30_000);

  it('the server refuses a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/dashboard/site-complexity-weighting');
    const body = { enabled: false, reason: 'Switch it off' };
    expect(await errCode(api.put('/settings/dashboard/site-complexity-weighting', { version: cur.version + 5, body }))).toBe('412:precondition_failed');
  });
});
