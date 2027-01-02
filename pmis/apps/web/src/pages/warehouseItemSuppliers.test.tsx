import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

/** Contract 0.15.1541 (migration 1541): a preferred supplier per item and a list of others. */
describe('Warehouse item suppliers', () => {
  it('lists two suppliers, makes the second the preferred one and removes the first', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-sup-open-ANT-900'));
    const save = async (partyIdx: number, state: string, reason: string) => {
      const dlg = await screen.findByTestId('wh-sup-dialog');
      const sel = within(dlg).getByTestId('wh-sup-party');
      await waitFor(() => expect(sel.querySelectorAll('option').length).toBeGreaterThan(2));
      await u.selectOptions(sel, sel.querySelectorAll('option')[partyIdx] as HTMLOptionElement);
      await u.selectOptions(within(dlg).getByTestId('wh-sup-state'), state);
      await u.type(within(dlg).getByRole('textbox', { name: /reason|السبب/i }), reason);
      await u.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    };
    await screen.findByTestId('wh-sup-empty');
    await save(1, 'listed', 'First supplier');
    await waitFor(() => expect(screen.getByTestId('wh-sup-list').querySelectorAll('li')).toHaveLength(1));
    await save(2, 'preferred', 'Best price');
    await waitFor(() => expect(screen.getByTestId('wh-sup-list').querySelectorAll('li')).toHaveLength(2));
    const items = screen.getByTestId('wh-sup-list').querySelectorAll('li');
    expect(items[0]).toHaveTextContent(/Preferred|مفضّل/);
    expect(items[1]).not.toHaveTextContent(/Preferred|مفضّل/);
    await save(1, 'removed', 'Not used');
    await waitFor(() => expect(screen.getByTestId('wh-sup-list').querySelectorAll('li')).toHaveLength(1));
  });
});
