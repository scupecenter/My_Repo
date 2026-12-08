import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRegisterRules } from '@/mocks/handlers.registerRules';
import { renderApp, signIn } from '@/test/utils';
import { LinkFills } from './LinkFills';

beforeEach(() => resetRegisterRules());

describe('link fill rules (0772, seeded by 5122)', () => {
  it('shows the three seeded delivery and invoice rules, all OFF until the owner turns one on', async () => {
    await signIn('pm');
    renderApp(<LinkFills />);
    expect(await screen.findByTestId('lf-row-invoices-procurement_record_id-latest_invoice_no')).toBeInTheDocument();
    expect(screen.getByTestId('lf-row-invoices-procurement_record_id-latest_invoice_date')).toBeInTheDocument();
    expect(screen.getByTestId('lf-row-warehouse-procurement_order_id-delivered_date')).toBeInTheDocument();
    expect(screen.queryByTestId('lf-empty')).not.toBeInTheDocument();
    expect((screen.getByTestId('lf-active-invoices-procurement_record_id-latest_invoice_no') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId('lf-active-warehouse-procurement_order_id-delivered_date') as HTMLInputElement).checked).toBe(false);
  });

  it('offers only target fields of the same type, and every sensible rule already exists', async () => {
    await signIn('pm');
    renderApp(<LinkFills />);
    await screen.findByTestId('lf-row-warehouse-procurement_order_id-delivered_date');
    await userEvent.selectOptions(screen.getByTestId('lf-new-link'), 'invoices/procurement_record_id');
    await userEvent.selectOptions(screen.getByTestId('lf-new-source'), 'invoice_no');
    const target = screen.getByTestId('lf-new-target');
    expect(within(target).queryByText('Latest invoice date')).toBeNull();
    await userEvent.selectOptions(screen.getByTestId('lf-new-source'), 'invoice_date');
    expect(within(target).queryByText('Latest invoice No.')).toBeNull();
    await userEvent.selectOptions(target, 'latest_invoice_date');
    expect(screen.getByTestId('lf-new-add')).toBeDisabled(); // the seed already carries this rule
  });

  it('turning a seeded rule on is a settings save with a reason', async () => {
    await signIn('pm');
    renderApp(<LinkFills />);
    await userEvent.click(await screen.findByTestId('lf-active-invoices-procurement_record_id-latest_invoice_no'));
    await userEvent.click(screen.getByTestId('lf-save'));
    const dlg = await screen.findByTestId('lf-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'Turn on the invoice number fill');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(screen.queryByTestId('lf-dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('lf-version').textContent).toMatch(/1/));
    expect((screen.getByTestId('lf-active-invoices-procurement_record_id-latest_invoice_no') as HTMLInputElement).checked).toBe(true);
  });
});
