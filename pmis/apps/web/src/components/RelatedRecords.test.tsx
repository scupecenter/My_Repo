import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RejectDialog } from './RejectDialog';
import { RelatedRecords } from './RelatedRecords';

describe('RelatedRecords merge follow (R3-18)', () => {
  it('shows a merged survivor and one generic entry for a link that does not resolve', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/issues/e9/related`, () => HttpResponse.json({ groups: [
      { direction: 'to', register_key: 'procurement', field: 'procurement_order_id', items: [{ entity_id: 'p2', record_id: 'r2', state: 'merged', title: 'PO-8', merged_from_entity_id: 'p1' }] },
      { direction: 'to', register_key: 'risks', field: 'risk_entity_id', items: [], no_access: true },
    ] })));
    renderApp(<RelatedRecords registerKey="issues" entityId="e9" />);
    expect(await screen.findByTestId('reg-related-merged')).toHaveTextContent('Merged duplicate');
    expect(screen.getByTestId('reg-related-noaccess')).toHaveTextContent('not available');
    expect(screen.getByTestId('reg-section-related')).not.toHaveTextContent('p1');
  });
});

describe('RejectDialog notice (void warning)', () => {
  it('shows the notice only when one is given', async () => {
    renderApp(<RejectDialog open title="Void" notice="2 records link here" onClose={() => undefined} onSend={() => undefined} />);
    expect(await screen.findByTestId('reject-notice')).toHaveTextContent('2 records link here');
import { RelatedRecords } from './RelatedRecords';

const item = (n: number) => ({ entity_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, record_id: `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`, state: 'approved', title: `PO-${n}` });

describe('RelatedRecords: one-click new linked record (L6)', () => {
  it('offers a new record of each register that declares a link to this one, with the link and site in the address', async () => {
    await signIn('pm');
    server.use(
      http.get(`${API_BASE}/registers/incidents/e1/related`, () => HttpResponse.json({ groups: [] })),
      http.get(`${API_BASE}/settings/register-links`, () => HttpResponse.json({ version: 1, can_edit: false, links: [
        { from_register: 'lessons_learned', field: 'incident_id', to_register: 'incidents', enabled: true },
        { from_register: 'issues', field: 'x_id', to_register: 'incidents', enabled: false },
        { from_register: 'incidents', field: 'permit_id', to_register: 'permits_hse', enabled: true },
      ] })),
    );
    renderApp(<RelatedRecords registerKey="incidents" entityId="e1" siteId="s1" siteCode="TRP-001" />);
    const a = await screen.findByTestId('reg-related-new-lessons_learned-incident_id');
    const href = a.getAttribute('href') ?? '';
    expect(href).toContain('/registers/lessons_learned?');
    expect(href).toContain('record=new');
    expect(href).toContain('link_field=incident_id');
    expect(href).toContain('link_to=e1');
    expect(href).toContain('link_site=s1');
    expect(screen.queryByTestId('reg-related-new-issues-x_id')).toBeNull();
    expect(screen.queryByTestId('reg-related-new-incidents-permit_id')).toBeNull();
  });
});

describe('related records panel (LH-2): counted and paged', () => {
  it('shows the total, the first page, and loads the next page on Show more', async () => {
    const calls: string[] = [];
    server.use(http.get('*/registers/warehouse/:id/related', ({ request }) => {
      const u = new URL(request.url); calls.push(u.search);
      const group = u.searchParams.get('group'), off = Number(u.searchParams.get('offset') ?? 0), lim = Number(u.searchParams.get('limit') ?? 10);
      const all = Array.from({ length: 30 }, (_, i) => item(i + 1));
      const g = { direction: 'from', register_key: 'procurement', field: 'x', total: 30, capped: false };
      return HttpResponse.json({ groups: [{ ...g, offset: group ? off : 0, items: all.slice(group ? off : 0, (group ? off : 0) + lim) }] });
    }));
    const u = userEvent.setup();
    renderApp(<RelatedRecords registerKey="warehouse" entityId="00000000-0000-4000-8000-0000000000aa" />);
    expect(await screen.findByTestId('reg-related-count-from-procurement')).toHaveTextContent('30');
    expect(screen.getAllByText(/^PO-/)).toHaveLength(10);
    await u.click(screen.getByTestId('reg-related-more-from-procurement'));
    expect(await screen.findByText('PO-35'.replace('35', '30'))).toBeInTheDocument();
    expect(screen.getAllByText(/^PO-/)).toHaveLength(30);
    expect(screen.queryByTestId('reg-related-more-from-procurement')).toBeNull();
    expect(calls.some((c) => c.includes('group=from%3Aprocurement%3Ax') && c.includes('offset=10'))).toBe(true);
  });
});
