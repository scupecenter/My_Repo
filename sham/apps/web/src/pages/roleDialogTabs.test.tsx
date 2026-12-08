import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Roles } from './Roles';

describe('N-042 role dialog in tabs', () => {
  it('shows one section at a time and keeps what was typed when switching', async () => {
    await signIn('pm'); await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Roles />);
    await screen.findByTestId('roles-list');
    await u.click(screen.getByTestId('role-new'));
    const dlg = await screen.findByTestId('role-dialog');
    expect(within(dlg).getByTestId('role-tabbtn-basics')).toHaveAttribute('aria-selected', 'true');
    await u.type(within(dlg).getByTestId('role-name-en'), 'Tabbed role');
    await u.click(within(dlg).getByTestId('role-tabbtn-defaults'));
    expect(within(dlg).getByTestId('role-tabbtn-defaults')).toHaveAttribute('aria-selected', 'true');
    expect(within(dlg).getByTestId('role-profile').closest('[role="tabpanel"]')).not.toHaveAttribute('hidden');
    expect(within(dlg).getByTestId('role-name-en').closest('[role="tabpanel"]')).toHaveAttribute('hidden');
    await u.click(within(dlg).getByTestId('role-tabbtn-basics'));
    await waitFor(() => expect(within(dlg).getByTestId('role-name-en')).toHaveValue('Tabbed role'));
    // a new role has no dashboard/audit section
    expect(within(dlg).queryByTestId('role-tabbtn-access')).toBeNull();
  });
});
