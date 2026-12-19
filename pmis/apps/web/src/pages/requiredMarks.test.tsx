import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Roles } from './Roles';
import { Users } from './Users';

describe('RequiredMark on the admin forms', () => {
  it('the role dialog marks the code and the English name, not the Arabic name', async () => {
    await signIn('pm'); await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Roles />);
    await screen.findByTestId('roles-list');
    await u.click(screen.getByTestId('role-new'));
    const dlg = await screen.findByTestId('role-dialog');
    expect(within(dlg.querySelector('label:has([data-testid="role-code"])') as HTMLElement).getByTestId('required-mark')).toBeInTheDocument();
    expect(within(dlg.querySelector('label:has([data-testid="role-name-en"])') as HTMLElement).getByTestId('required-mark')).toBeInTheDocument();
    expect(within(dlg.querySelector('label:has([data-testid="role-name-ar"])') as HTMLElement).queryByTestId('required-mark')).toBeNull();
  });
  it('the new user dialog marks the name and the email, not the phone', async () => {
    await signIn('pm'); await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Users />);
    await u.click(await screen.findByTestId('users-new'));
    const dlg = await screen.findByTestId('new-user-dialog');
    for (const id of ['new-user-name', 'new-user-email']) expect(within(dlg.querySelector(`label:has([data-testid="${id}"])`) as HTMLElement).getByTestId('required-mark')).toBeInTheDocument();
    expect(within(dlg.querySelector('label:has([data-testid="new-user-phone"])') as HTMLElement).queryByTestId('required-mark')).toBeNull();
  });
});
