import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Announcements } from './Announcements';

const row = (n: number) => ({
  id: `99000000-0000-4000-8000-${String(n).padStart(12, '0')}`, title: `Notice ${n}`, created_at: `2026-11-${String(30 - (n % 28)).padStart(2, '0')}T10:00:00Z`,
  created_by: { id: 'u1', display_name: 'Sender' }, recipient_count: 1, agree_count: 0, disagree_count: 0, pending_count: 1, audience_all: true,
});

describe('lists read in pages (200 at a time)', () => {
  it('Announcements asks for 200, shows the count of the total and loads the next page on request, keeping the first rows', async () => {
    const calls: { limit: string | null; cursor: string | null }[] = [];
    server.use(http.get(`${API_BASE}/announcements`, ({ request }) => {
      const u = new URL(request.url);
      calls.push({ limit: u.searchParams.get('limit'), cursor: u.searchParams.get('cursor') });
      const second = u.searchParams.get('cursor') === 'c2';
      return HttpResponse.json({ items: second ? [row(3)] : [row(1), row(2)], page: { limit: 200, next_cursor: second ? null : 'c2', total: 3 } });
    }));
    await signIn('pm');
    renderApp(<Announcements />);
    await screen.findByTestId(`ann-row-${row(1).id}`);
    expect(calls[0]).toEqual({ limit: '200', cursor: null });
    expect(screen.getByTestId('load-more-count')).toHaveTextContent('Showing 2 of 3');
    expect(screen.queryByTestId(`ann-row-${row(3).id}`)).toBeNull();
    await userEvent.click(screen.getByTestId('load-more'));
    await screen.findByTestId(`ann-row-${row(3).id}`);
    expect(calls[1]).toEqual({ limit: '200', cursor: 'c2' });
    expect(within(screen.getByTestId('ann-list')).getAllByRole('row')).toHaveLength(3);
    await waitFor(() => expect(screen.queryByTestId('load-more-bar')).toBeNull());
  });

  it('shows no control when the whole list fits in one page, and says "more available" when the server sends no total', async () => {
    server.use(http.get(`${API_BASE}/announcements`, () => HttpResponse.json({ items: [row(1)], page: { limit: 200, next_cursor: null } })));
    await signIn('pm');
    const a = renderApp(<Announcements />);
    await screen.findByTestId(`ann-row-${row(1).id}`);
    expect(screen.queryByTestId('load-more')).toBeNull();
    a.unmount();
    server.use(http.get(`${API_BASE}/announcements`, () => HttpResponse.json({ items: [row(1)], page: { limit: 200, next_cursor: 'c2' } })));
    renderApp(<Announcements />);
    expect(await screen.findByTestId('load-more-count')).toHaveTextContent('Showing 1. More are available.');
  });
});
