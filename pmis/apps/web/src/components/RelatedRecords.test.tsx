import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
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

describe('LNK-S2 one label on every linked record', () => {
  it('reads the pages not loaded yet and puts the chosen label on each linked record once', async () => {
    const posts: { id: string; body: Record<string, unknown> }[] = [];
    server.use(
      http.get('*/labels', () => HttpResponse.json({ items: [{ id: '00000000-0000-4000-8000-0000000000l1'.replace('l', '1'), name: 'Urgent', colour: 'red', is_active: true, link_count: 0 }] })),
      http.get('*/labels/links', () => HttpResponse.json({ items: [] })),
      http.get('*/registers/warehouse/:id/related', ({ request }) => {
        const u = new URL(request.url);
        const group = u.searchParams.get('group'), off = Number(u.searchParams.get('offset') ?? 0), lim = Number(u.searchParams.get('limit') ?? 10);
        const all = Array.from({ length: 12 }, (_, i) => item(i + 1));
        const o = group ? off : 0;
        return HttpResponse.json({ groups: [{ direction: 'from', register_key: 'procurement', field: 'x', total: 12, capped: false, offset: o, items: all.slice(o, o + lim) }] });
      }),
      http.post('*/labels/:id/assign', async ({ params, request }) => { posts.push({ id: String(params.id), body: (await request.json()) as Record<string, unknown> }); return HttpResponse.json({ on: true }); }),
    );
    const u = userEvent.setup();
    renderApp(<RelatedRecords registerKey="warehouse" entityId="00000000-0000-4000-8000-0000000000aa" />);
    await u.selectOptions(await screen.findByTestId('reg-related-label-pick'), '00000000-0000-4000-8000-0000000000l1'.replace('l', '1'));
    await u.click(screen.getByTestId('reg-related-label-all'));
    expect(await screen.findByTestId('reg-related-label-done')).toHaveTextContent('12 labelled, 0 failed, 0 not tried');
    expect(posts).toHaveLength(12);
    expect(new Set(posts.map((p) => p.body.ref_id)).size).toBe(12);
    expect(posts.every((p) => p.body.kind === 'register_record' && p.body.context === 'procurement')).toBe(true);
  });

  it('one failed assign does not stop the rest: the result shows done and failed', async () => {
    let n = 0;
    server.use(
      http.get('*/labels', () => HttpResponse.json({ items: [{ id: '00000000-0000-4000-8000-000000000011', name: 'Urgent', colour: 'red', is_active: true, link_count: 0 }] })),
      http.get('*/labels/links', () => HttpResponse.json({ items: [] })),
      http.get('*/registers/warehouse/:id/related', ({ request }) => {
        const u = new URL(request.url);
        const group = u.searchParams.get('group'), off = Number(u.searchParams.get('offset') ?? 0), lim = Number(u.searchParams.get('limit') ?? 10);
        const all = Array.from({ length: 12 }, (_, i) => item(i + 1));
        const o = group ? off : 0;
        return HttpResponse.json({ groups: [{ direction: 'from', register_key: 'procurement', field: 'x', total: 12, capped: false, offset: o, items: all.slice(o, o + lim) }] });
      }),
      http.post('*/labels/:id/assign', () => { n += 1; return n % 4 === 0 ? HttpResponse.json({ code: 'forbidden' }, { status: 403 }) : HttpResponse.json({ on: true }); }),
    );
    const u = userEvent.setup();
    renderApp(<RelatedRecords registerKey="warehouse" entityId="00000000-0000-4000-8000-0000000000aa" />);
    await u.selectOptions(await screen.findByTestId('reg-related-label-pick'), '00000000-0000-4000-8000-000000000011');
    await u.click(screen.getByTestId('reg-related-label-all'));
    expect(await screen.findByTestId('reg-related-label-done')).toHaveTextContent('9 labelled, 3 failed, 0 not tried');
    expect(n).toBe(12);
  });
});
