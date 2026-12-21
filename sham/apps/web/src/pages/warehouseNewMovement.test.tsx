import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { server } from '@/mocks/server';
import { Warehouse } from './Warehouse';
import { buildMovementBody } from './WarehouseNewMovement';

const F = { doc_no: ' ', doc_date: '', condition: '' as const, remark: '', po: '', reason: '' };
describe('new Warehouse document by hand (AUD-WH-MOVEMENT-SCREEN-STEP9)', () => {
  it('builds the body: a site only for DN and RN, empty fields left out, lines without item or quantity dropped, serials one per line', () => {
    const l = (o: object) => ({ key: 1, item_id: 'i1', qty: '3', approved: '', condition: '' as const, serials: '', ...o });
    expect(buildMovementBody('te_dn', 's1', F, [l({}), l({ item_id: '' }), l({ qty: '' })])).toEqual({ record_type: 'te_dn', site_id: 's1', lines: [{ item_id: 'i1', qty: 3 }] });
    expect(buildMovementBody('adj', 's1', { ...F, reason: 'count' }, [l({ qty: '-2', approved: '1', condition: 'Faulty', serials: 'A\n\n B ' })]))
      .toEqual({ record_type: 'adj', reason: 'count', lines: [{ item_id: 'i1', qty: -2, qty_approved: 1, condition: 'Faulty', serials: ['A', 'B'] }] });
  });

  it('opens from the movements tab, needs a site for a DN, and posts the document', async () => {
    await signIn('pm');
    let sent: Record<string, unknown> | null = null;
    server.use(http.post('*/warehouse/movements', async ({ request }) => {
      sent = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json({ id: 'm-new', doc_no: 'DN-NEW', status: 'pending', kind: 'issue', lines: [], version: 1 }, { status: 201 });
    }));
    renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse?tab=movements' });
    const u = userEvent.setup();
    await screen.findByTestId('wh-movement-table'); await waitFor(() => expect(screen.queryByText('Loading')).toBeNull()); await new Promise((r) => setTimeout(r, 500));
    await u.click(await screen.findByTestId('wh-nm-open'));
    await screen.findByTestId('wh-nm');
    expect(within(screen.getByTestId('wh-nm-type')).getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual(['te_dn', 'cw_dn', 'te_rn', 'cw_rn', 'pl', 'open', 'adj']);
    expect(screen.getByTestId('wh-nm-submit')).toBeDisabled();
    await u.selectOptions(screen.getByTestId('wh-nm-type'), 'pl');
    expect(screen.getByTestId('wh-nm-nosite')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('wh-nm-item-0').querySelectorAll('option').length).toBeGreaterThan(1));
    await u.selectOptions(screen.getByTestId('wh-nm-item-0'), screen.getByTestId('wh-nm-item-0').querySelectorAll('option')[1]!.getAttribute('value')!);
    await u.type(screen.getByTestId('wh-nm-qty-0'), '4');
    await u.click(screen.getByTestId('wh-nm-submit'));
    await waitFor(() => expect(sent).toMatchObject({ record_type: 'pl', lines: [{ qty: 4 }] }));
    await waitFor(() => expect(screen.queryByTestId('wh-nm')).not.toBeInTheDocument());
  });
});
