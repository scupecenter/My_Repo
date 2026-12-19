import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

/** Warehouse lots (migration 3822): the receipt dialog carries lot and expiry per line while the option is on, and shows no lot fields while it is off. */
const show = () => renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse' });
const lotsOn = async () => {
  const cur = await api.get<{ version: number }>('/settings/warehouse-lots');
  await api.post('/__mock/step-up');
  await api.put('/settings/warehouse-lots', { version: cur.version, body: { enabled: true, reason: 'lots on for the test' } });
};

describe('Warehouse receipt with lots', () => {
  it('shows no lot fields while the option is off', async () => {
    await signIn('pm');
    show();
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-stock'));
    await u.click(await screen.findByTestId('wh-rc-open'));
    const dlg = await screen.findByTestId('wh-rc');
    expect(within(dlg).queryByTestId('wh-rc-lot-add-0')).toBeNull();
    const items = await api.get<{ items: { item_id: string }[] }>('/warehouse/stock');
    const err = await api.post('/warehouse/movements', { body: { record_type: 'pl', lines: [{ item_id: items.items[0]!.item_id, qty: 1, lots: [{ lot_no: 'L-X', qty: 1 }] }] } }).then(() => null, (e: { status?: number }) => e);
    expect(err?.status).toBe(422);
  });

  it('sends the lots of a receipt line with their expiry dates while the option is on', async () => {
    await signIn('pm');
    await lotsOn();
    show();
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-stock'));
    await u.click(await screen.findByTestId('wh-rc-open'));
    const dlg = await screen.findByTestId('wh-rc');
    const sel = within(dlg).getByTestId('wh-rc-item-0');
    const opt = within(sel).getAllByRole('option')[1]! as HTMLOptionElement;
    await u.selectOptions(sel, opt.value);
    await u.type(within(dlg).getByTestId('wh-rc-qty-0'), '5');
    await u.click(within(dlg).getByTestId('wh-rc-lot-add-0'));
    await u.type(within(dlg).getByTestId('wh-rc-lot-no-0-0'), 'L-RC-1');
    await u.type(within(dlg).getByTestId('wh-rc-lot-expiry-0-0'), '2027-06-30');
    await u.type(within(dlg).getByTestId('wh-rc-lot-qty-0-0'), '5');
    await u.click(within(dlg).getByRole('button', { name: /create receipt|إنشاء إيصال استلام/i }));
    await waitFor(() => expect(screen.queryByTestId('wh-rc')).toBeNull());
    const mvs = await api.get<{ items: { doc_no: string; lines: { lots?: { lot_no: string; expiry_date?: string | null; qty: number }[] }[] }[] }>('/warehouse/movements', { query: { status: 'pending' } });
    const mine = mvs.items.find((m) => m.lines.some((l) => (l.lots ?? []).some((x) => x.lot_no === 'L-RC-1')));
    expect(mine?.lines[0]?.lots).toEqual([{ lot_no: 'L-RC-1', expiry_date: '2027-06-30', qty: 5 }]);
    // whLots is module state that is never reset: put the option back off for the tests that follow
    const cur = await api.get<{ version: number }>('/settings/warehouse-lots');
    await api.post('/__mock/step-up');
    await api.put('/settings/warehouse-lots', { version: cur.version, body: { enabled: false, reason: 'lots off again' } });
  });
});
