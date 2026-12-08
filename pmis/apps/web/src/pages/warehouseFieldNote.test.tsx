import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { applyTheme } from '@/i18n';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

const Routed = () => (
  <Routes>
    <Route path="/warehouse" element={<Warehouse />} />
  </Routes>
);
const show = (route: string) => { applyTheme('light'); return renderApp(<Routed />, { route, locale: 'en' }); };

describe('Warehouse field note (10c)', () => {
  it('pre-fills the unit and the last quantity of the picked item and saves a receipt that waits for approval', async () => {
    await signIn('pm');
    show('/warehouse?tab=movements');
    const u = userEvent.setup();
    fireEvent.click(await screen.findByTestId('wh-fn-open'));
    const dlg = await screen.findByTestId('wh-fn');
    const itemSel = within(dlg).getByTestId('wh-fn-item');
    const opt = await within(itemSel).findByRole('option', { name: /ANT-900/ });
    await u.selectOptions(itemSel, opt);
    expect(within(dlg).getByTestId('wh-fn-unit')).toHaveTextContent('pcs');
    expect(within(dlg).getByTestId('wh-fn-unit')).toHaveTextContent('Last: 40');
    expect((within(dlg).getByTestId('wh-fn-qty') as HTMLInputElement).value).toBe('40');
    const siteSel = within(dlg).getByTestId('wh-fn-site');
    await waitFor(() => expect(siteSel.querySelectorAll('option').length).toBeGreaterThan(1));
    await u.selectOptions(siteSel, siteSel.querySelectorAll('option')[1]!);
    await u.type(within(dlg).getByTestId('wh-fn-reason'), 'field receipt');
    await u.click(within(dlg).getByTestId('wh-fn-submit'));
    const row = await screen.findByTestId('wh-mv-RN-2026-0008');
    expect(row).toHaveAttribute('data-status', 'pending');
    expect(within(row).getByTestId('wh-mv-status-RN-2026-0008')).toHaveTextContent('Pending');
  });

  it('keeps the save disabled until an item, a site and a positive quantity are set', async () => {
    await signIn('pm');
    show('/warehouse?tab=movements');
    const u = userEvent.setup();
    fireEvent.click(await screen.findByTestId('wh-fn-open'));
    const dlg = await screen.findByTestId('wh-fn');
    expect(within(dlg).getByTestId('wh-fn-submit')).toBeDisabled();
    const itemSel = within(dlg).getByTestId('wh-fn-item');
    await u.selectOptions(itemSel, await within(itemSel).findByRole('option', { name: /CBL-FEED/ }));
    expect(within(dlg).getByTestId('wh-fn-unit')).toHaveTextContent('m');
    expect((within(dlg).getByTestId('wh-fn-qty') as HTMLInputElement).value).toBe('100');
    // The site of the item's last movement is picked for the user, so the three needs are met.
    const siteSel = within(dlg).getByTestId('wh-fn-site') as HTMLSelectElement;
    expect(siteSel.value).not.toBe('');
    expect(within(dlg).getByTestId('wh-fn-submit')).not.toBeDisabled();
    await u.selectOptions(siteSel, '');
    expect(within(dlg).getByTestId('wh-fn-submit')).toBeDisabled();
    await u.selectOptions(siteSel, siteSel.querySelectorAll('option')[1]!);
    expect(within(dlg).getByTestId('wh-fn-submit')).not.toBeDisabled();
    const qty = within(dlg).getByTestId('wh-fn-qty');
    await u.clear(qty);
    expect(within(dlg).getByTestId('wh-fn-submit')).toBeDisabled();
    await u.type(qty, '5');
    expect(within(dlg).getByTestId('wh-fn-submit')).not.toBeDisabled();
  });
});
