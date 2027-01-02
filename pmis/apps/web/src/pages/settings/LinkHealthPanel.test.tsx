import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn, pickSelect } from '@/test/utils';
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

describe('LinkHealthPanel page (LH-12)', () => {
  const data = { items: [
    { register_key: 'issues', field_code: 'procurement_order_id', target_register: 'procurement', rows: 2, with_value: 2, orphan_rows: 0, empty_rows: 0, orphans: [], empties: [] },
    { register_key: 'invoices', field_code: 'procurement_record_id', target_register: 'procurement', rows: 5, with_value: 3, orphan_rows: 2, empty_rows: 1,
      orphans: [{ record_id: 'r1', entity_id: 'abcdef12-0000', value: 'x' }], empties: [{ record_id: 'r2', entity_id: '12345678-0000' }] },
  ] };
  it('totals, lists the worst link first, filters and searches, and offers the empty records too', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/links/health`, () => HttpResponse.json(data)));
    renderApp(<LinkHealthPanel />);
    expect(await screen.findByTestId('link-health-total-broken')).toHaveTextContent('2 broken');
    expect(screen.getByTestId('link-health-total-links')).toHaveTextContent('2 links');
    const items = screen.getAllByTestId(/^link-health-(issues|invoices)-/);
    expect(items[0]).toHaveAttribute('data-testid', 'link-health-invoices-procurement_record_id');
    expect(screen.getByTestId('link-health-add-r2')).toHaveAttribute('href', '/registers/invoices?record=r2');
    await pickSelect(userEvent, screen.getByTestId('link-health-show'), 'healthy');
    expect(screen.queryByTestId('link-health-invoices-procurement_record_id')).toBeNull();
    expect(screen.getByTestId('link-health-issues-procurement_order_id')).toBeInTheDocument();
    await userEvent.type(screen.getByTestId('link-health-search'), 'zzz');
    expect(await screen.findByTestId('link-health-none')).toBeInTheDocument();
  });
});
