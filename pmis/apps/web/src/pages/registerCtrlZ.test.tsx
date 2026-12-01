import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const Routed = () => <Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>;

describe('Ctrl+Z undoes the last register edit (same 8-second undo as the toast)', () => {
  it('puts the old value back outside text fields, and leaves a text field to itself', async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/registers/procurement?view=grid' });
    const grid = await screen.findByTestId('register-grid');
    const row = await waitFor(() => {
      const r = grid.querySelector('[role="row"][data-state="entry"]');
      if (!r) throw new Error('no editable row');
      return r as HTMLElement;
    });
    const col = () => row.querySelector('[data-col="f:po_wo_no"]') as HTMLElement;
    const old = col().textContent;
    const u = userEvent.setup();
    await u.click((col().querySelector('[data-editable]') ?? col()) as HTMLElement);
    const input = within(await screen.findByTestId('grid-edit-po_wo_no')).getByRole('textbox');
    await u.clear(input);
    await u.type(input, 'WO-CTRLZ-1{Enter}');
    await waitFor(() => expect(col()).toHaveTextContent('WO-CTRLZ-1'));
    // inside a text field Ctrl+Z is the field's own: the undo does not run
    await u.click((col().querySelector('[data-editable]') ?? col()) as HTMLElement);
    const again = within(await screen.findByTestId('grid-edit-po_wo_no')).getByRole('textbox');
    again.focus();
    await u.keyboard('{Control>}z{/Control}');
    await u.keyboard('{Escape}');
    await waitFor(() => expect(col()).toHaveTextContent('WO-CTRLZ-1'));
    // outside text fields it runs the undo once
    (document.activeElement as HTMLElement | null)?.blur();
    await u.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(col().textContent).toBe(old));
    expect(await screen.findByText('Change undone.', { exact: false })).toBeInTheDocument();
  }, 20_000);
});

describe('N-080: the change-history panel (last 10 changes with revert)', () => {
  it('lists the saved edit and reverts it from the panel', async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/registers/procurement?view=grid' });
    const grid = await screen.findByTestId('register-grid');
    const row = await waitFor(() => {
      const r = grid.querySelector('[role="row"][data-state="entry"]');
      if (!r) throw new Error('no editable row');
      return r as HTMLElement;
    });
    const col = () => row.querySelector('[data-col="f:po_wo_no"]') as HTMLElement;
    const old = col().textContent;
    const u = userEvent.setup();
    await u.click((col().querySelector('[data-editable]') ?? col()) as HTMLElement);
    const input = within(await screen.findByTestId('grid-edit-po_wo_no')).getByRole('textbox');
    await u.clear(input);
    await u.type(input, 'WO-HIST-1{Enter}');
    await waitFor(() => expect(col()).toHaveTextContent('WO-HIST-1'));
    await u.click(await screen.findByTestId('register-history-toggle'));
    const panel = await screen.findByTestId('register-history');
    const item = panel.querySelector('li[data-testid^="register-history-"]') as HTMLElement;
    expect(item).toBeTruthy();
    const id = item.dataset.testid!.replace('register-history-', '');
    await u.click(screen.getByTestId(`register-history-revert-${id}`));
    await waitFor(() => expect(col().textContent).toBe(old));
    expect(screen.getByTestId(`register-history-used-${id}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`register-history-revert-${id}`)).not.toBeInTheDocument();
  }, 20_000);
});
