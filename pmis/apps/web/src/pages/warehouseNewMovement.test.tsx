import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { applyTheme } from '@/i18n';
import { siteMeta } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { buildMovementBody, MOVEMENT_TYPES } from '@/api/warehouseMovements';
import { Warehouse } from './Warehouse';

/** Warehouse step 9: the new delivery or return note dialog posts to the existing POST /warehouse/movements. */
const Routed = () => (
  <Routes>
    <Route path="/warehouse" element={<Warehouse />} />
  </Routes>
);
const COMBOS = [['en', 'light'], ['ar', 'dark']] as const;
const show = (locale: 'en' | 'ar' = 'en', theme: 'light' | 'dark' = 'light') => { applyTheme(theme); return renderApp(<Routed />, { route: '/warehouse', locale }); };
const open = async (u: ReturnType<typeof userEvent.setup>) => { await u.click(await screen.findByTestId('wh-tab-movements')); await u.click(await screen.findByTestId('wh-mv-new')); return screen.findByTestId('wh-newmv'); };

describe('new Warehouse document', () => {
  it.each(COMBOS)('offers the four site document types in %s, %s theme', async (locale, theme) => {
    await signIn('pm');
    show(locale, theme);
    const u = userEvent.setup();
    const dlg = await open(u);
    expect(within(dlg).getAllByRole('option').filter((o) => /^(te|cw)_(dn|rn)$/.test(o.getAttribute('value') ?? '')).map((o) => o.getAttribute('value'))).toEqual(['te_dn', 'cw_dn', 'te_rn', 'cw_rn']);
    expect(screen.getByTestId('wh-newmv-submit')).toBeDisabled();
    expect(document.documentElement.dir).toBe(locale === 'ar' ? 'rtl' : 'ltr');
  });

  it('keeps the submit closed until a site, an item and a quantity are given, and does not offer one item twice', async () => {
    await signIn('pm');
    show();
    const u = userEvent.setup();
    await open(u);
    await u.type(screen.getByTestId('reg-site-search'), siteMeta(0).code);
    await u.click(await screen.findByText(siteMeta(0).code, { selector: '[data-testid="reg-site-results"] *' }));
    expect(screen.getByTestId('wh-newmv-submit')).toBeDisabled();
    const sel = screen.getByTestId('wh-newmv-item-0') as HTMLSelectElement;
    await waitFor(() => expect(sel.options.length).toBeGreaterThan(1));
    await u.selectOptions(sel, sel.options[1]!.value);
    expect(screen.getByTestId('wh-newmv-submit')).toBeDisabled();                        // no quantity yet
    await u.type(screen.getByTestId('wh-newmv-qty-0'), '3');
    expect(screen.getByTestId('wh-newmv-submit')).toBeEnabled();
    await u.click(screen.getByTestId('wh-newmv-add'));
    const second = screen.getByTestId('wh-newmv-item-1') as HTMLSelectElement;
    expect(Array.from(second.options).find((o) => o.value === sel.options[1]!.value)?.disabled).toBe(true);
    expect(screen.getByTestId('wh-newmv-submit')).toBeDisabled();                        // the new line is empty
  });

  it('posts the document and closes with the new number', async () => {
    await signIn('pm');
    let posted: { body: { record_type: string; site_id: string; lines: { qty: number }[] } } | null = null;
    server.use(http.post(`${API_BASE}/warehouse/movements`, async ({ request }) => {
      posted = { body: (await request.json()) as never };
      return HttpResponse.json({ id: 'n1', doc_no: 'DN-2026-0777', record_type: 'te_dn', kind: 'issue', status: 'pending', site_id: siteMeta(0).code, lines: [], version: 1 }, { status: 201 });
    }));
    show();
    const u = userEvent.setup();
    await open(u);
    await u.selectOptions(screen.getByTestId('wh-newmv-type'), 'cw_rn');
    await u.type(screen.getByTestId('reg-site-search'), siteMeta(0).code);
    await u.click(await screen.findByText(siteMeta(0).code, { selector: '[data-testid="reg-site-results"] *' }));
    const sel = screen.getByTestId('wh-newmv-item-0') as HTMLSelectElement;
    await waitFor(() => expect(sel.options.length).toBeGreaterThan(1));
    await u.selectOptions(sel, sel.options[1]!.value);
    await u.type(screen.getByTestId('wh-newmv-qty-0'), '3');
    await u.click(screen.getByTestId('wh-newmv-submit'));
    await waitFor(() => expect(screen.queryByTestId('wh-newmv')).not.toBeInTheDocument());
    expect(posted).toMatchObject({ body: { record_type: 'cw_rn', lines: [{ qty: 3 }] } });
  });

  it('shows the stock message when the server refuses for lack of stock', async () => {
    await signIn('pm');
    server.use(http.post(`${API_BASE}/warehouse/movements`, () => HttpResponse.json({ type: 'about:blank', title: 'Conflict', status: 409, code: 'insufficient_stock' }, { status: 409, headers: { 'content-type': 'application/problem+json' } })));
    show();
    const u = userEvent.setup();
    await open(u);
    await u.type(screen.getByTestId('reg-site-search'), siteMeta(0).code);
    await u.click(await screen.findByText(siteMeta(0).code, { selector: '[data-testid="reg-site-results"] *' }));
    const sel = screen.getByTestId('wh-newmv-item-0') as HTMLSelectElement;
    await waitFor(() => expect(sel.options.length).toBeGreaterThan(1));
    await u.selectOptions(sel, sel.options[1]!.value);
    await u.type(screen.getByTestId('wh-newmv-qty-0'), '9999');
    await u.click(screen.getByTestId('wh-newmv-submit'));
    expect(await screen.findByTestId('wh-newmv-error')).toHaveTextContent('Not enough stock');
  });

  it('builds the body: a site only for DN and RN, empty fields left out, lines without item or quantity dropped, serials one per line', () => {
    const F = { doc_no: ' ', doc_date: '', condition: '' as const, remark: '', po: '', reason: '' };
    const l = (o: object) => ({ key: 1, item_id: 'i1', qty: '3', approved: '', condition: '' as const, serials: '', ...o });
    expect(buildMovementBody('te_dn', 's1', F, [l({}), l({ item_id: '' }), l({ qty: '' })])).toEqual({ record_type: 'te_dn', site_id: 's1', lines: [{ item_id: 'i1', qty: 3 }] });
    expect(buildMovementBody('adj', 's1', { ...F, reason: 'count' }, [l({ qty: '-2', approved: '1', condition: 'Faulty', serials: 'A\n\n B ' })]))
      .toEqual({ record_type: 'adj', reason: 'count', lines: [{ item_id: 'i1', qty: -2, qty_approved: 1, condition: 'Faulty', serials: ['A', 'B'] }] });
    expect(buildMovementBody('pl', null, { ...F, doc_no: ' PL-9 ', po: ' PO-1 ', condition: 'Good' }, [l({})]))
      .toEqual({ record_type: 'pl', doc_no: 'PL-9', condition: 'Good', procurement_order_id: 'PO-1', lines: [{ item_id: 'i1', qty: 3 }] });
  });

  it('offers all seven types; a packing list needs no site and posts the document number, order and per-line condition', async () => {
    await signIn('pm');
    let posted: { body: Record<string, unknown> } | null = null;
    server.use(http.post(`${API_BASE}/warehouse/movements`, async ({ request }) => {
      posted = { body: (await request.json()) as never };
      return HttpResponse.json({ id: 'n2', doc_no: 'PL-2026-0001', record_type: 'pl', kind: 'receipt', status: 'pending', lines: [], version: 1 }, { status: 201 });
    }));
    show();
    const u = userEvent.setup();
    const dlg = await open(u);
    expect(within(screen.getByTestId('wh-newmv-type')).getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual([...MOVEMENT_TYPES]);
    await u.selectOptions(screen.getByTestId('wh-newmv-type'), 'pl');
    expect(within(dlg).getByTestId('wh-newmv-nosite')).toBeInTheDocument();
    await u.type(screen.getByTestId('wh-newmv-docno'), 'PL-77');
    await u.type(screen.getByTestId('wh-newmv-po'), 'PO-5');
    const sel = screen.getByTestId('wh-newmv-item-0') as HTMLSelectElement;
    await waitFor(() => expect(sel.options.length).toBeGreaterThan(1));
    await u.selectOptions(sel, sel.options[1]!.value);
    await u.type(screen.getByTestId('wh-newmv-qty-0'), '4');
    await u.selectOptions(screen.getByTestId('wh-newmv-linecond-0'), 'Faulty');
    await u.click(screen.getByTestId('wh-newmv-submit'));
    await waitFor(() => expect(screen.queryByTestId('wh-newmv')).not.toBeInTheDocument());
    expect(posted).toMatchObject({ body: { record_type: 'pl', doc_no: 'PL-77', procurement_order_id: 'PO-5', lines: [{ qty: 4, condition: 'Faulty' }] } });
    expect((posted as unknown as { body: Record<string, unknown> }).body.site_id).toBeUndefined();
  });

  it('accepts a negative quantity for an adjustment only', async () => {
    await signIn('pm');
    show();
    const u = userEvent.setup();
    await open(u);
    const sel = screen.getByTestId('wh-newmv-item-0') as HTMLSelectElement;
    await waitFor(() => expect(sel.options.length).toBeGreaterThan(1));
    await u.selectOptions(sel, sel.options[1]!.value);
    await u.selectOptions(screen.getByTestId('wh-newmv-type'), 'adj');
    await u.type(screen.getByTestId('wh-newmv-qty-0'), '-2');
    expect(screen.getByTestId('wh-newmv-submit')).toBeEnabled();
    await u.selectOptions(screen.getByTestId('wh-newmv-type'), 'pl');
    expect(screen.getByTestId('wh-newmv-submit')).toBeDisabled();
  });
});
