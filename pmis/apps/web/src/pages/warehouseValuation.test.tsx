import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

/** 1497: serial lookup (item 8) and valuation (item 9) on the Stock tab. The valuation is off by default and a System Admin turns it on. */
const show = (locale: 'en' | 'ar' = 'en') => renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse?tab=stock', locale });

describe('Warehouse serial lookup and valuation', () => {
  it('shows no value or cost column while the valuation is off, and offers the switch to the admin', async () => {
    await signIn('pm');
    show();
    await screen.findByTestId('wh-stock-table');
    expect(screen.queryByTestId('wh-stock-total-value')).toBeNull();
    expect(screen.queryByText('Stock value')).toBeNull();
    expect(await screen.findByTestId('wh-val-toggle')).toHaveAttribute('title');
  });

  it('turns the valuation on with a reason and then shows the value columns and the unit cost field', async () => {
    await signIn('pm');
    show();
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-val-toggle'));
    const dlg = await screen.findByTestId('wh-val');
    await u.type(within(dlg).getByRole('textbox'), 'Finance wants the stock value');
    await u.click(within(dlg).getByRole('button', { name: 'Save' }));
    expect(await screen.findByTestId('wh-stock-total-value')).toBeInTheDocument();
    expect(screen.getByText('Stock value')).toBeInTheDocument();
    await u.click(screen.getByTestId('wh-rc-open'));
    expect(await screen.findByTestId('wh-rc-cost-0')).toBeInTheDocument();
  });

  it('sums the stock value per currency, never mixed, and names the item currency in the receive form', async () => {
    // 0.15.2783: the demo valuation costs ANT-900 in USD (40 x 250) and CBL-FEED in the base LYD (1200 x 1.5); RRU-3 has no costed receipt.
    await signIn('pm');
    show();
    const u = userEvent.setup();
    await screen.findByTestId('wh-stock-table');
    if (!screen.queryByTestId('wh-stock-total-value')) {
      // the mock keeps the valuation setting across the tests of this file; turn it on only when it is off
      await u.click(await screen.findByTestId('wh-val-toggle'));
      const dlg = await screen.findByTestId('wh-val');
      await u.type(within(dlg).getByRole('textbox'), 'Finance wants the stock value');
      await u.click(within(dlg).getByRole('button', { name: 'Save' }));
    }
    const chip = await screen.findByTestId('wh-stock-total-value');
    await waitFor(() => expect(chip).toHaveTextContent('10,000'));
    expect(chip).toHaveTextContent('1,800');
    expect(chip).not.toHaveTextContent('11,800');
    expect(await screen.findByTestId('wh-stock-ANT-900-stock_value')).toHaveTextContent('10,000');
    expect(await screen.findByTestId('wh-stock-CBL-FEED-stock_value')).toHaveTextContent('1,800');
    expect(await screen.findByTestId('wh-stock-RRU-3-stock_value')).toHaveTextContent('—');
    await u.click(screen.getByTestId('wh-rc-open'));
    const cost = await screen.findByTestId('wh-rc-cost-0');
    expect(cost).toHaveAttribute('placeholder', expect.stringContaining('LYD'));
    await u.selectOptions(screen.getByTestId('wh-rc-item-0'), 'b0000000-0000-4000-8000-000000000001'); // ANT-900 (warehouseData id('b', 1))
    expect(cost).toHaveAttribute('placeholder', expect.stringContaining('USD'));
  });

  it('finds a serial and shows its state, history and Tools & Equipment record', async () => {
    await signIn('pm');
    show();
    const u = userEvent.setup();
    await u.type(await screen.findByTestId('wh-serial-input'), 'SN-DEMO-1');
    await u.click(screen.getByTestId('wh-serial-go'));
    expect(await screen.findByTestId('wh-serial-state')).toHaveTextContent('Issued');
    expect(screen.getByTestId('wh-serial-equipment')).toHaveTextContent('TE-0001');
    expect(within(screen.getByTestId('wh-serial-history')).getAllByRole('listitem')).toHaveLength(2);
  });

  it('says so when a serial is unknown', async () => {
    await signIn('pm');
    show('ar');
    const u = userEvent.setup();
    await u.type(await screen.findByTestId('wh-serial-input'), 'NOPE');
    await u.click(screen.getByTestId('wh-serial-go'));
    await waitFor(() => expect(screen.getByTestId('wh-serial-none')).toBeInTheDocument());
  });
});
