import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { MatDeliverySite } from '@/api/matRecon';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { MatDeliveryPanel } from './MatDeliveryPanel';

/** G-12: the delivery confirmation is computed from the posted DN movements; nothing is typed. */
const site = (over: Partial<MatDeliverySite> = {}): MatDeliverySite => ({ computed: true, items: [{ item_id: 'i1', code: 'CBL', name_en: 'Cable', unit: 'm', delivered: 300, dn_count: 2, dn_last: '2026-11-30', dn_refs: ['DN-101', 'DN-118'], supplied: 500 }], ...over });

describe('MatDeliveryPanel', () => {
  it('shows the computed delivery per item with the DN documents', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/warehouse/reconciliation/sites/s1/delivery`, () => HttpResponse.json(site())));
    renderApp(<MatDeliveryPanel siteId="s1" />);
    expect(await screen.findByTestId('mat-delivery-qty-CBL')).toHaveTextContent('300');
    const row = screen.getByTestId('mat-delivery-row-CBL');
    expect(row).toHaveTextContent('2');
    expect(row).toHaveTextContent('DN-101, DN-118');
    expect(row).toHaveTextContent('500');
  });
  it('shows nothing when the computation is off', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/warehouse/reconciliation/sites/s2/delivery`, () => HttpResponse.json(site({ computed: false, items: [] }))));
    renderApp(<MatDeliveryPanel siteId="s2" />);
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId('mat-delivery')).toBeNull();
  });
});
