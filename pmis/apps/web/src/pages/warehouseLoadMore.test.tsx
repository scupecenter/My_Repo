import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { WarehouseItem } from '@/api/types';
import { server } from '@/mocks/server';
import { applyTheme } from '@/i18n';
import { renderApp, signIn } from '@/test/utils';
import { Warehouse } from './Warehouse';

/** The warehouse lists read page by page ("Load more"), an item save still shows at once on the paged cache,
 * and the demand says when its answer is cut at 500 sites (contract 0.15.2440). */
const Routed = () => (
  <Routes>
    <Route path="/warehouse" element={<Warehouse />} />
  </Routes>
);
const show = (route: string) => { applyTheme('light'); return renderApp(<Routed />, { route, locale: 'en' }); };

const item = (n: number, code: string, name: string): WarehouseItem & { deletable: boolean } =>
  ({ id: `f000000${n}-0000-4000-8000-00000000000${n}`, code, name_en: name, name_ar: name, uom: 'pcs', category: 'Antennas', serial_tracked: false, is_active: true, version: 1, as_built_item_code: null, code_source: 'master', need_rules: [], deletable: true });

const twoPages = (renamed: () => string | null) =>
  http.get(`${API_BASE}/warehouse/items`, ({ request }) => {
    const c = new URL(request.url).searchParams.get('cursor');
    if (!c) return HttpResponse.json({ items: [item(1, 'PG-1', renamed() ?? 'Page one item')], page: { limit: 200, next_cursor: 'p2', total: 2 } });
    return HttpResponse.json({ items: [item(2, 'PG-2', 'Page two item')], page: { limit: 200, next_cursor: null, total: 2 } });
  });

describe('Warehouse lists read page by page', () => {
  it('Load more appends the next page and the note goes away at the end', async () => {
    await signIn('pm');
    server.use(twoPages(() => null));
    show('/warehouse');
    expect(await screen.findByTestId('wh-item-PG-1')).toBeInTheDocument();
    expect(screen.queryByTestId('wh-item-PG-2')).not.toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-items-more-load'));
    expect(await screen.findByTestId('wh-item-PG-2')).toBeInTheDocument();
    expect(screen.getByTestId('wh-item-PG-1')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('wh-items-more')).not.toBeInTheDocument());
  });

  it('an item save still shows at once when the list holds more than one page', async () => {
    await signIn('pm');
    let name: string | null = null;
    server.use(
      twoPages(() => name),
      http.patch(`${API_BASE}/warehouse/items/:id`, async ({ request, params }) => {
        const b = (await request.json()) as { name_en: string };
        name = b.name_en;
        return HttpResponse.json({ ...item(1, 'PG-1', name), id: params.id, version: 2 });
      }),
    );
    show('/warehouse');
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-items-more-load'));
    await screen.findByTestId('wh-item-PG-2');
    await u.click(screen.getByTestId('wh-edit-PG-1'));
    await u.clear(screen.getByTestId('wh-f-name_en'));
    await u.type(screen.getByTestId('wh-f-name_en'), 'Renamed item');
    await u.type(screen.getByTestId('wh-dialog-reason'), 'name fix');
    await u.click(screen.getByTestId('wh-dialog-submit'));
    await waitFor(() => expect(within(screen.getByTestId('wh-item-PG-1')).getByText('Renamed item')).toBeInTheDocument());
    expect(screen.getByTestId('wh-item-PG-2')).toBeInTheDocument();
  }, 15_000);

  it('says when the demand answer is cut at 500 sites', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/warehouse/demand`, () => HttpResponse.json({ days: 90, planned_sites: 500, truncated: true, items: [] })));
    show('/warehouse');
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-demand'));
    expect(await screen.findByTestId('wh-demand-truncated')).toBeInTheDocument();
    expect(screen.getByTestId('wh-demand-sites')).toHaveTextContent('500');
  });

  it('the demand table scrolls sideways on a phone instead of widening the page', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/warehouse/demand`, () => HttpResponse.json({ days: 90, planned_sites: 1, items: [] })));
    show('/warehouse');
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-demand'));
    const tbl = await screen.findByTestId('wh-demand-table');
    expect(tbl.parentElement).toHaveClass('overflow-x-auto');
  });

  it('says when the supplier returns list is cut at 500', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/warehouse/rma`, () => HttpResponse.json({ items: [], truncated: true })));
    show('/warehouse');
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-rma'));
    expect(await screen.findByTestId('wh-rma-more')).toBeInTheDocument();
  });
});
