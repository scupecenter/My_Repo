import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Profiles } from './Profiles';

describe('N-043 profile grid helpers', () => {
  it('searches, ticks a row and a column, and shows the difference before saving', async () => {
    await signIn('pm'); await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Profiles />);
    await screen.findByTestId('profiles-list');
    await u.click(screen.getByTestId('profile-new'));
    const dlg = await screen.findByTestId('profile-dialog');
    await waitFor(() => expect(within(dlg).getAllByTestId(/^grant-row-/).length).toBeGreaterThan(3));
    expect(within(dlg).getByTestId('profile-diff')).toHaveTextContent(/No change|لا فرق/);
    const first = within(dlg).getAllByTestId(/^grant-row-/)[0];
    await u.click(first);
    expect(within(dlg).getByTestId('profile-diff')).not.toHaveTextContent(/No change|لا فرق/);
    await u.click(first);
    expect(within(dlg).getByTestId('profile-diff')).toHaveTextContent(/No change|لا فرق/);
    const col = within(dlg).getAllByTestId(/^grant-col-/)[0];
    await u.click(col);
    expect(within(dlg).getByTestId('profile-diff')).not.toHaveTextContent(/No change|لا فرق/);
    const all = within(dlg).getAllByTestId(/^grant-row-/).length;
    await u.type(within(dlg).getByTestId('profile-grid-search'), 'zzzz-no-such-module');
    expect(within(dlg).queryAllByTestId(/^grant-row-/).length).toBe(0);
    await u.clear(within(dlg).getByTestId('profile-grid-search'));
    expect(within(dlg).getAllByTestId(/^grant-row-/).length).toBe(all);
  });
});
