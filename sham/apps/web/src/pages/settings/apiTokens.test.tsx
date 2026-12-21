import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Security, API tokens (migration 0890, contract 0.15.731): off by default; an admin turns it on, makes a read-only token, sees the secret once and ends the token. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/tokens' });
const submit = async (u: ReturnType<typeof userEvent.setup>, reason: string) => {
  await u.type(await screen.findByTestId('tokens-dialog-reason'), reason);
  await u.click(screen.getByTestId('tokens-dialog-submit'));
};

describe('Settings, API tokens', () => {
  it('is off by default and cannot make a token; turning it on lets a person make one, see the secret once and end it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-api-tokens')).toBeInTheDocument();
    expect(screen.getByTestId('tokens-enabled')).not.toBeChecked();
    expect(screen.getByTestId('tokens-off')).toBeInTheDocument();
    expect(screen.getByTestId('tokens-create')).toBeDisabled();
    expect(await screen.findByTestId('tokens-none')).toBeInTheDocument();

    await u.click(screen.getByTestId('tokens-enabled'));
    await u.click(screen.getByTestId('tokens-save'));
    await api.post('/__mock/step-up');
    await submit(u, 'A report script needs it');
    await waitFor(() => expect(screen.queryByTestId('tokens-off')).toBeNull());

    await u.type(screen.getByTestId('tokens-name'), 'Report script');
    expect(screen.getByTestId('tokens-create')).toBeDisabled(); // no scope chosen yet
    await u.click(screen.getByTestId('tokens-scope-sites:read'));
    await u.click(screen.getByTestId('tokens-create'));
    await api.post('/__mock/step-up');
    await submit(u, 'A report script needs it');
    expect(await screen.findByTestId('tokens-secret')).toHaveTextContent(/^pmt_/);
    await u.click(screen.getByTestId('tokens-secret-done'));
    expect(screen.queryByTestId('tokens-secret')).toBeNull();

    const row = (await screen.findAllByTestId(/^token-row-/))[0]!;
    expect(row).toHaveTextContent('Report script');
    const id = row.getAttribute('data-testid')!.replace('token-row-', '');
    expect(screen.getByTestId(`token-state-${id}`)).toHaveTextContent('Active');
    await u.click(screen.getByTestId(`token-revoke-${id}`));
    await api.post('/__mock/step-up');
    await submit(u, 'The script is retired');
    await waitFor(() => expect(screen.getByTestId(`token-state-${id}`)).toHaveTextContent('Ended'));
    expect(screen.queryByTestId(`token-revoke-${id}`)).toBeNull();
  });
});
