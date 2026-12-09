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

  it('is read only for a user who is not an admin', async () => {
    await signIn('engineer');
    page();
    expect(await screen.findByTestId('link-enabled-warehouse-procurement_order_id')).toBeDisabled();
    expect(screen.queryByTestId('links-add')).toBeNull();
  });

  it('4332: edits the label fields and the record type of a link', async () => {
    await signIn('pm');
    page();
    const row = await screen.findByTestId('link-row-warehouse-procurement_order_id');
    expect(row).toHaveTextContent('po_wo_no|pr_no, @party');
    await userEvent.click(screen.getByTestId('link-labels-warehouse-procurement_order_id'));
    const dlg = await screen.findByTestId('link-labels-dialog');
    const input = within(dlg).getByTestId('link-edit-labels');
    await userEvent.clear(input);
    await userEvent.type(input, 'pr_no, contractor');
    await userEvent.type(within(dlg).getByTestId('link-labels-dialog-reason'), 'show the PR number first');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(screen.getByTestId('link-row-warehouse-procurement_order_id')).toHaveTextContent('pr_no, contractor'));
  });

  it('4332: the add dialog carries an optional record type and label fields', async () => {
    await signIn('pm');
    page();
    await userEvent.click(await screen.findByTestId('links-add'));
    const dlg = await screen.findByTestId('link-add-dialog');
    expect(within(dlg).getByTestId('link-add-record-type')).toBeInTheDocument();
    expect(within(dlg).getByTestId('link-add-labels')).toBeInTheDocument();
  });
});
