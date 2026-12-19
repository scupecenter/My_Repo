import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { resetRegisterLinks } from '@/mocks/handlers.registerLinks';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterLinksPanel } from './RegisterLinksPanel';

const page = () => renderApp(<Routes><Route path="/x" element={<RegisterLinksPanel />} /></Routes>, { route: '/x' });
beforeEach(() => resetRegisterLinks());

describe('register link catalogue (0713)', () => {
  it('switches a link off with a reason, and nothing is removed', async () => {
    await signIn('pm');
    page();
    const sw = await screen.findByTestId('link-enabled-warehouse-procurement_order_id');
    expect(sw).toBeChecked();
    await userEvent.click(sw);
    const dlg = await screen.findByTestId('link-flag-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'pause this link');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(screen.getByTestId('link-enabled-warehouse-procurement_order_id')).not.toBeChecked());
    expect(screen.getByTestId('link-row-issues-risk_entity_id')).toBeInTheDocument();
  });

  it('edits the picker labels and filters of a link (4102)', async () => {
    await signIn('pm');
    page();
    await userEvent.click(await screen.findByTestId('link-edit-warehouse-procurement_order_id'));
    const dlg = await screen.findByTestId('link-edit-dialog');
    await userEvent.type(within(dlg).getByTestId('link-labels'), 'po_wo_no|pr_no, @party');
    await userEvent.type(within(dlg).getByTestId('link-data-in'), 'order_status = approved, in_review');
    await userEvent.type(within(dlg).getByTestId('link-data-not-like'), 'order_status = cancel%');
    await userEvent.type(within(dlg).getByTestId('link-edit-dialog-reason'), 'labels and filters');
    await userEvent.click(within(dlg).getByTestId('link-edit-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('link-filters-warehouse-procurement_order_id')).toHaveTextContent('po_wo_no|pr_no, @party'));
    expect(screen.getByTestId('link-filters-warehouse-procurement_order_id')).toHaveTextContent('1');
    // an invalid filter line keeps the dialog open
    await userEvent.click(screen.getByTestId('link-edit-warehouse-procurement_order_id'));
    const dlg2 = await screen.findByTestId('link-edit-dialog');
    const din = within(dlg2).getByTestId('link-data-in');
    await userEvent.clear(din);
    await userEvent.type(din, 'not a filter line!');
    expect(screen.getByTestId('link-edit-invalid')).toBeInTheDocument();
  });

  it('shows what the existing records would do under Enforce, before the switch', async () => {
    await signIn('pm');
    page();
    await userEvent.click(await screen.findByTestId('link-check-warehouse-procurement_order_id'));
    const res = await screen.findByTestId('link-check-result-warehouse-procurement_order_id');
    expect(res).toHaveTextContent('12');
    expect(res).toHaveTextContent('2');
  });

  it('checks every link in one pass (admin only)', async () => {
    await signIn('pm');
    page();
    await userEvent.click(await screen.findByTestId('links-check-all'));
    const res = await screen.findByTestId('link-check-result-warehouse-procurement_order_id');
    expect(res).toHaveTextContent('12');
  });

  it('is read only for a user who is not an admin', async () => {
    await signIn('engineer');
    page();
    expect(await screen.findByTestId('link-enabled-warehouse-procurement_order_id')).toBeDisabled();
    expect(screen.queryByTestId('links-add')).toBeNull();
    expect(screen.queryByTestId('links-check-all')).toBeNull();
  });

  it('shows the shared error with a retry when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/register-links`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));
    page();
    expect(await screen.findByTestId('links-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('links-loading-error-retry')).toBeInTheDocument();
  });
});
