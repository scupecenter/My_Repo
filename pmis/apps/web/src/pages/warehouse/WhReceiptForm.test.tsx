import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { WhReceiptForm } from './WhReceiptForm';
import en from '../../i18n/en.json';
import ar from '../../i18n/ar.json';

/** Warehouse receipt form: every text key exists in English and Arabic. */
describe('receipt form i18n', () => {
  it('has the same keys in EN and AR', () => {
    const a = Object.keys((en as unknown as Record<string, Record<string, string>>).whReceipt!).sort();
    const b = Object.keys((ar as unknown as Record<string, Record<string, string>>).whReceipt!).sort();
    expect(b).toEqual(a);
  });
});

/** Warehouse receipt form: field checks and the save path, against the mock API. */
describe('receipt form behaviour', () => {
  it('renders the shipment fields and one empty line', async () => {
    await signIn('pm');
    renderApp(<WhReceiptForm />);
    expect(await screen.findByTestId('wh-receipt-form')).toBeInTheDocument();
    for (const id of ['wh-rc-doc_no', 'wh-rc-doc_date', 'wh-rc-shipment_no', 'wh-rc-invoice_no', 'wh-rc-bol_awb_no', 'wh-rc-ship_date', 'wh-rc-parent', 'wh-rc-retro', 'wh-rc-code-0', 'wh-rc-qty-0', 'wh-rc-save'])
      expect(screen.getByTestId(id)).toBeInTheDocument();
  });

  it('rejects a quantity of zero before any lookup or save', async () => {
    await signIn('pm');
    renderApp(<WhReceiptForm />);
    const u = userEvent.setup();
    await u.type(await screen.findByTestId('wh-rc-code-0'), 'ANT-900');
    await u.type(screen.getByTestId('wh-rc-qty-0'), '0');
    await u.click(screen.getByTestId('wh-rc-save'));
    expect(await screen.findByTestId('wh-rc-error')).toHaveTextContent('the quantity must be above zero');
    expect(screen.queryByTestId('wh-rc-done')).not.toBeInTheDocument();
  });

  it('rejects an item code the lookup does not know', async () => {
    await signIn('pm');
    renderApp(<WhReceiptForm />);
    const u = userEvent.setup();
    await u.type(await screen.findByTestId('wh-rc-code-0'), 'UNKNOWN');
    await u.type(screen.getByTestId('wh-rc-qty-0'), '2');
    await u.click(screen.getByTestId('wh-rc-save'));
    expect(await screen.findByTestId('wh-rc-error')).toHaveTextContent('no item or variant has this code');
    expect(screen.queryByTestId('wh-rc-done')).not.toBeInTheDocument();
  });

  it('saves the typed receipt and clears the line for the next one', async () => {
    await signIn('pm');
    renderApp(<WhReceiptForm />);
    const u = userEvent.setup();
    await u.type(await screen.findByTestId('wh-rc-doc_no'), 'D-1');
    await u.type(screen.getByTestId('wh-rc-code-0'), 'ANT-900');
    await u.type(screen.getByTestId('wh-rc-qty-0'), '2');
    await u.click(screen.getByTestId('wh-rc-save'));
    expect(await screen.findByTestId('wh-rc-done')).toHaveTextContent('D-1');
    expect(screen.getByTestId('wh-rc-code-0')).toHaveValue('');
    expect(screen.getByTestId('wh-rc-doc_no')).toHaveValue('');
  });
});
