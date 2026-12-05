import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

/** Smoke test: the demand tab of the warehouse is the standard table (screen wh-demand), with its rows from the mock. */
describe('Warehouse demand tab on the standard table', () => {
  it('shows the table with its header row and a data row, or the empty state', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
    await userEvent.setup().click(await screen.findByTestId('wh-tab-demand'));
    const table = await screen.findByTestId('wh-demand-table');
    expect(within(table).getAllByRole('columnheader').length).toBeGreaterThan(0);
    await waitFor(() => expect(table.querySelectorAll('[data-testid^="wh-demand-"]').length + document.querySelectorAll('[data-testid="wh-demand-empty"]').length).toBeGreaterThan(0));
  });
});
