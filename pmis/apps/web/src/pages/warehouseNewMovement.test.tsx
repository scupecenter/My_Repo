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
});
