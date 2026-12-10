import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

const REASON = 'The whiteboard is not needed this quarter';
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/whiteboard' });
const state = () => api.get<{ enabled: boolean }>('/whiteboards/settings');

/** Settings > Screens > Whiteboard (FT-37, 0.15.8075): the same switch as PUT /whiteboards/settings, with a reason; a person without the right sees it read-only. */
describe('Settings > Screens > Whiteboard', () => {
  it('a settings admin switches the whiteboard off with a reason and back on', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('page-whiteboard-settings');
    expect(screen.getByTestId('wbset-enabled')).toBeChecked();
    expect(screen.getByTestId('wbset-save')).toBeDisabled();
    await u.click(screen.getByTestId('wbset-enabled'));
    await u.click(screen.getByTestId('wbset-save'));
    expect(await screen.findByTestId('wbset-confirm')).toBeInTheDocument();
    await u.type(screen.getByTestId('wbset-dialog-reason'), REASON);
    await u.click(screen.getByTestId('wbset-dialog-submit'));
    await waitFor(async () => expect((await state()).enabled).toBe(false));
    await waitFor(() => expect(screen.getByTestId('wbset-enabled')).not.toBeChecked());
    expect(screen.getByTestId('wbset-save')).toBeDisabled();
    await u.click(screen.getByTestId('wbset-enabled'));
    await u.click(screen.getByTestId('wbset-save'));
    await u.type(await screen.findByTestId('wbset-dialog-reason'), REASON);
    await u.click(screen.getByTestId('wbset-dialog-submit'));
    await waitFor(async () => expect((await state()).enabled).toBe(true));
  });

  it('a person without the settings right reads the state and cannot change it', async () => {
    await signIn('reviewer');
    open();
    expect(await screen.findByTestId('wbset-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('wbset-enabled')).toBeDisabled();
    expect(screen.queryByTestId('wbset-save')).toBeNull();
  });
});
