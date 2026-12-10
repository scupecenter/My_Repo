import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRegisterLinks } from '@/mocks/handlers.registerLinks';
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

  it('is read only for a user who is not an admin', async () => {
    await signIn('engineer');
    page();
    expect(await screen.findByTestId('link-enabled-warehouse-procurement_order_id')).toBeDisabled();
    expect(screen.queryByTestId('links-add')).toBeNull();
  });
});
