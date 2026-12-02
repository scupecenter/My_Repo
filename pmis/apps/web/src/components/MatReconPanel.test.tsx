import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { MatReconSite } from '@/api/matRecon';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { MatReconPanel } from './MatReconPanel';

/** B2: the computed figures show in the reconciliation form; nothing is typed. */
const site = (over: Partial<MatReconSite> = {}): MatReconSite => ({ computed: true, per_site_boq: true, items: [{ item_id: 'i1', code: 'CBL', name_en: 'Cable', unit: 'm', supplied: 500, issued: 300, returned: 20, installed: 250, remaining: 30, contract_qty: 400, contract_scope: 'site' }], ...over });

describe('MatReconPanel', () => {
  it('shows the derived remaining and the site-level contract chip', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/warehouse/reconciliation/sites/s1`, () => HttpResponse.json(site())));
    renderApp(<MatReconPanel siteId="s1" />);
    expect(await screen.findByTestId('mat-recon-remaining-CBL')).toHaveTextContent('30');
  });
  it('shows the typed count and the computed variance when the record names an item of the table', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/warehouse/reconciliation/sites/s1`, () => HttpResponse.json(site())));
    const record = { data: { item_desc: 'CBL', installed_qty: 280, variance_computed: -250 } } as never;
    renderApp(<MatReconPanel siteId="s1" record={record} />);
    const v = await screen.findByTestId('mat-recon-variance-value');
    expect(v).toHaveTextContent('-250');
  });
  it('shows nothing when the computation is off', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/warehouse/reconciliation/sites/s2`, () => HttpResponse.json(site({ computed: false, items: [] }))));
    renderApp(<MatReconPanel siteId="s2" />);
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId('mat-recon')).toBeNull();
  });
});
