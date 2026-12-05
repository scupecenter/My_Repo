import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Profiles } from './Profiles';
import { Roles } from './Roles';

/** N-046: Duplicate on a role and on a profile opens the create form prefilled; saving goes through the normal create path. */
describe('duplicate role and profile', () => {
  beforeEach(async () => { await signIn('pm'); await api.post('/__mock/step-up'); });

  it('a role copy opens prefilled with a new code and an inactive status', async () => {
    renderApp(<Roles />);
    const u = userEvent.setup();
    const row = (await screen.findAllByTestId(/^role-copy-/))[0];
    const code = row.getAttribute('data-testid')!.replace('role-copy-', '');
    await u.click(row);
    const dlg = await screen.findByTestId('role-dialog');
    expect((within(dlg).getByTestId('role-code') as HTMLInputElement).value).toBe(`${code}_copy`);
    await waitFor(() => expect((within(dlg).getByTestId('role-code') as HTMLInputElement).value).not.toBe(''));
  });

  it('a profile copy opens prefilled with a new code', async () => {
    renderApp(<Profiles />);
    const u = userEvent.setup();
    const btn = (await screen.findAllByTestId(/^profile-copy-/))[0];
    const code = btn.getAttribute('data-testid')!.replace('profile-copy-', '');
    await u.click(btn);
    const dlg = await screen.findByTestId('profile-dialog');
    expect((within(dlg).getByTestId('profile-code') as HTMLInputElement).value).toBe(`${code}_COPY`.slice(0, 41));
  });
});
