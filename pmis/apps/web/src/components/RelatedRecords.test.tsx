import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '@/mocks/server';
import { renderApp } from '@/test/utils';
import { RelatedRecords } from './RelatedRecords';

const item = (n: number) => ({ entity_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, record_id: `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`, state: 'approved', title: `PO-${n}` });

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
