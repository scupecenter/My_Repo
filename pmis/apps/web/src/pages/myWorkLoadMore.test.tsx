import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { MyWork } from './MyWork';

/** A bucket longer than one page is not cut off silently: Show more fetches the next page by cursor. */
describe('My work paging', () => {
  beforeEach(async () => { await signIn('pm'); });
  it('Show more adds the next page of a bucket', async () => {
    const real = await api.get<{ items: { id: string; bucket?: string }[]; page: Record<string, unknown> }>('/me/tasks', { query: { bucket: 'do_now', limit: 200 } });
    expect(real.items.length).toBeGreaterThan(1);
    const seen: (string | null)[] = [];
    server.use(http.get(`${API_BASE}/me/tasks`, ({ request }) => {
      const u = new URL(request.url);
      if (u.searchParams.get('bucket') !== 'do_now') return HttpResponse.json({ ...real, items: [], page: { ...real.page, next_cursor: null }, counts: { total: 0, filtered: 0 } });
      const c = u.searchParams.get('cursor');
      seen.push(c);
      return HttpResponse.json(c ? { ...real, items: real.items.slice(1, 2), page: { ...real.page, next_cursor: null } } : { ...real, items: real.items.slice(0, 1), page: { ...real.page, next_cursor: 'abc' } });
    }));
    const u = userEvent.setup();
    renderApp(<MyWork />);
    await u.click(await screen.findByTestId('my-work-more-do_now'));
    await waitFor(() => expect(screen.queryByTestId('my-work-more-do_now')).toBeNull());
    expect(seen).toEqual([null, 'abc']);
  });
});
