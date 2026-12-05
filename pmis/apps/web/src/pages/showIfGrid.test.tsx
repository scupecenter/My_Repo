import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { recId } from '@/mocks/registersData';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const Routed = () => (
  <Routes>
    <Route path="/registers/:key" element={<RegisterPage />} />
  </Routes>
);
const clear = () => api.put('/registers/procurement/fields/po_wo_no/show-if', { body: { rule: null, reason: 'Not needed any more' } });

describe('the grid cell editor and the bulk dialog follow the show-if rule (UX-4)', () => {
  afterEach(async () => { cleanup(); await signIn('pm'); await clear(); });

  it('a cell whose rule hides it on that row is not edited inline; with no rule it is', async () => {
    await signIn('pm');
    await api.put('/registers/procurement/fields/po_wo_no/show-if', { body: { rule: { states: ['approved'] }, reason: 'Show it once approved' } });
    renderApp(<Routed />, { route: '/registers/procurement?view=grid' });
    const grid = await screen.findByTestId('register-grid');
    const row = await waitFor(() => {
      const r = grid.querySelector('tr[data-state="entry"]');
      if (!r) throw new Error('no entry row');
      return r as HTMLElement;
    });
    expect(row.querySelector('td[data-col="f:po_wo_no"]')).not.toHaveAttribute('data-editable');
    cleanup();
    await clear();
    renderApp(<Routed />, { route: '/registers/procurement?view=grid' });
    const grid2 = await screen.findByTestId('register-grid');
    const row2 = await waitFor(() => {
      const r = grid2.querySelector('tr[data-state="entry"]');
      if (!r) throw new Error('no entry row');
      return r as HTMLElement;
    });
    expect(row2.querySelector('td[data-col="f:po_wo_no"]')).toHaveAttribute('data-editable', 'true');
  });

  it('the bulk dialog leaves out a column its rule hides on a selected record and says so', async () => {
    await signIn('pm');
    await api.put('/registers/procurement/fields/po_wo_no/show-if', { body: { rule: { states: ['approved'] }, reason: 'Show it once approved' } });
    renderApp(<Routed />, { route: '/registers/procurement' });
    const u = userEvent.setup();
    await screen.findByTestId(`reg-row-${recId(1)}`);
    await u.click(screen.getByTestId('register-select-all'));
    await u.click(screen.getByTestId('register-bulk-set'));
    const dlg = await screen.findByTestId('bulk-set-dialog');
    expect(within(dlg).getByTestId('bulk-set-left-out')).toBeInTheDocument();
    const sel = within(dlg).getByTestId('bulk-set-field');
    expect(sel.querySelector('option[value="po_wo_no"]')).toBeNull();
    expect(sel.querySelector('option[value="po_wo_date"]')).not.toBeNull();
  });
});
