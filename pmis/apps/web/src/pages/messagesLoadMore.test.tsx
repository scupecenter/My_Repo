import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';

const th = (n: number) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, subject: `Thread ${n}`, unread: false, last_message_at: '2026-12-01T00:00:00Z', last_message_preview: 'x', other: { display_name: 'Sam', employee_id: 'E9' } });

/** More than one page of conversations is not cut off silently: Show more fetches the next page by cursor. */
describe('Messages thread list paging', () => {
  beforeEach(async () => { await signIn('pm'); });
  it('Show more adds the next page', async () => {
    const seen: (string | null)[] = [];
    server.use(http.get(`${API_BASE}/messages/threads`, ({ request }) => {
      const u = new URL(request.url);
      if (u.searchParams.get('limit') === '1') return HttpResponse.json({ items: [], page: { limit: 1, next_cursor: null }, unread_total: 0 });
      const c = u.searchParams.get('cursor');
      seen.push(c);
      return HttpResponse.json(c
        ? { items: [th(3)], page: { limit: 100, next_cursor: null }, unread_total: 0 }
        : { items: [th(1), th(2)], page: { limit: 100, next_cursor: 'abc' }, unread_total: 0 });
    }));
    const u = userEvent.setup();
    renderApp(<Messages />);
    await u.click(await screen.findByTestId('threads-more'));
    await waitFor(() => expect(screen.getByText('Thread 3')).toBeInTheDocument());
    expect(screen.queryByTestId('threads-more')).toBeNull();
    expect(seen).toEqual([null, 'abc']);
  });
});
