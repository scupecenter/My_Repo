import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const Routed = () => (
  <Routes>
    <Route path="/registers/:key" element={<RegisterPage />} />
  </Routes>
);

/** LH-16: bulk link and unlink on a register with a declared link. The preview counts first, then every record is saved through the edit path. */
describe('Bulk link', () => {
  it('links the selected records to one record, with a preview, and can clear the link', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/dismantle/links`, () => HttpResponse.json({ items: [{ field: 'procurement_order_id', target_register: 'procurement', target_record_type: null, same_site: false, enforce: false }] })));
    const u = userEvent.setup();
    renderApp(<Routed />, { route: '/registers/dismantle' });
    await screen.findByTestId('register-select-all');
    await waitFor(() => expect(screen.getAllByTestId(/^reg-row-/).length).toBeGreaterThan(0));
    await u.click(screen.getByTestId('register-select-all'));
    await u.click(await screen.findByTestId('register-bulk-link'));
    const dlg = await screen.findByTestId('bulk-link-dialog');
    expect(screen.getByTestId('bulk-link-apply')).toBeDisabled();
    const field = within(dlg).getByTestId('bulk-link-field');
    const fopt = within(field).getAllByRole('option').find((o) => (o as HTMLOptionElement).value !== '') as HTMLOptionElement;
    await u.selectOptions(field, fopt.value);
    expect(screen.getByTestId('bulk-link-preview').textContent).toMatch(/can be changed/);
    expect(screen.getByTestId('bulk-link-apply')).toBeDisabled(); // no target yet
    const target = await within(dlg).findByTestId('bulk-link-target');
    await waitFor(() => expect(within(target).getAllByRole('option').length).toBeGreaterThan(1));
    await u.selectOptions(target, (within(target).getAllByRole('option')[1] as HTMLOptionElement).value);
    await u.click(screen.getByTestId('bulk-link-apply'));
    expect(await screen.findByText(/Done:/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('bulk-link-dialog')).toBeNull());

    if (!screen.queryByTestId('register-bulk-link')) await u.click(screen.getByTestId('register-select-all'));
    await u.click(await screen.findByTestId('register-bulk-link'));
    const d2 = await screen.findByTestId('bulk-link-dialog');
    await u.selectOptions(within(d2).getByTestId('bulk-link-field'), fopt.value);
    await u.click(within(d2).getByTestId('bulk-link-mode-unlink'));
    expect(within(d2).queryByTestId('bulk-link-target')).toBeNull();
    expect(within(d2).getByTestId('bulk-link-apply')).toBeEnabled();
  });
});
