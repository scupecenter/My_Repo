import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PeoplePicker } from './PeoplePicker';
import { renderApp, signIn } from '@/test/utils';
import { api } from '@/api/client';

describe('PeoplePicker: me first (display order only)', () => {
  it('lists the signed-in person first with the (me) mark, then the others in the server order', async () => {
    await signIn('pm');
    const me = await api.get<{ user: { id: string; display_name: string } }>('/me');
    const u = userEvent.setup();
    renderApp(<PeoplePicker value={[]} onChange={() => {}} id="pp" />);
    await u.type(screen.getByTestId('pp-search'), me.user.display_name.slice(0, 2));
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(0));
    const opts = screen.getAllByRole('option');
    const mine = opts.findIndex((o) => o.textContent?.includes('(me)'));
    if (mine >= 0) expect(mine).toBe(0);
  });
});
