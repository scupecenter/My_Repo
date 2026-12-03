import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

const open = (tab: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: `/admin/settings/${tab}` });

describe('SL-2: Mail kinds and Mail policy use the shared bar', () => {
  it('Mail kinds and Mail policy each get a bar row; Save is off until a change, Discard restores the values', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open('alerts/mail');
    const kinds = await screen.findByTestId('page-mail-kinds');
    const bar = await screen.findByTestId('settings-bar');
    expect(within(bar).getByTestId('mail-kinds-save')).toBeDisabled();
    expect(within(bar).getByTestId('mail-policy-save')).toBeDisabled();
    expect(within(kinds).queryByTestId('mail-kinds-save')).toBeNull();
    await u.click(screen.getByTestId('mail-kind-mention'));
    expect(within(bar).getByTestId('mail-kinds-save')).toBeEnabled();
    expect(within(bar).getByTestId('mail-policy-save')).toBeDisabled();
    await u.click(screen.getByTestId('settings-bar-discard-mk'));
    expect(screen.getByTestId('mail-kind-mention')).not.toBeChecked();
    expect(within(bar).getByTestId('mail-kinds-save')).toBeDisabled();
  });
});
