import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { LinkHealthPanel } from './LinkHealthPanel';

describe('LinkHealthPanel (L3)', () => {
  it('shows the broken and the empty counts per link and a one-click open for each broken record', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/links/health`, () => HttpResponse.json({ items: [
      { register_key: 'invoices', field_code: 'procurement_record_id', target_register: 'procurement', rows: 5, with_value: 4, orphan_rows: 2, empty_rows: 1,
        orphans: [{ record_id: 'r1', entity_id: 'abcdef12-0000', site_id: null, value: 'x' }], empties: [] },
      { register_key: 'issues', field_code: 'procurement_order_id', target_register: 'procurement', rows: 2, with_value: 2, orphan_rows: 0, empty_rows: 0, orphans: [], empties: [] },
    ] })));
    renderApp(<LinkHealthPanel />);
    expect(await screen.findByTestId('link-health-orphans-invoices-procurement_record_id')).toHaveTextContent('2 broken');
    expect(screen.getByTestId('link-health-empty-invoices-procurement_record_id')).toHaveTextContent('1 with no link');
    expect(screen.getByTestId('link-health-fix-r1')).toHaveAttribute('href', '/registers/invoices?record=r1');
    expect(screen.getByTestId('link-health-ok-issues-procurement_order_id')).toBeInTheDocument();
  });

  it('shows nothing when the caller may not read the report', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/links/health`, () => HttpResponse.json({ code: 'forbidden' }, { status: 403 })));
    renderApp(<LinkHealthPanel />);
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByTestId('link-health-panel')).not.toBeInTheDocument();
  });
});
