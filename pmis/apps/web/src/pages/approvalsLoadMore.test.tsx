import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Approvals } from './Approvals';

/** A longer inbox is not cut off silently: Show more fetches the next page by cursor and the rows join the list. */
describe('Approvals inbox paging', () => {
  beforeEach(async () => { await signIn('pm'); });
  it('Show more adds the next page', async () => {
    const seen: (string | null)[] = [];
    const real = await api.get<{ items: unknown[]; page: Record<string, unknown> }>('/approvals', { query: { tab: 'all', q: '', limit: 200 } });
    expect(real.items.length).toBeGreaterThan(1);
    server.use(http.get(`${API_BASE}/approvals`, ({ request }) => {
      const c = new URL(request.url).searchParams.get('cursor');
      seen.push(c);
      return HttpResponse.json(c ? { ...real, items: real.items.slice(1, 2), page: { ...real.page, next_cursor: null } } : { ...real, items: real.items.slice(0, 1), page: { ...real.page, next_cursor: 'abc' } });
    }));
    const u = userEvent.setup();
    renderApp(<Approvals />);
    await u.click(await screen.findByTestId('approvals-more'));
    await waitFor(() => expect(screen.getAllByTestId(/^approval-row-/)).toHaveLength(2));
    expect(screen.queryByTestId('approvals-more')).toBeNull();
    expect(seen).toEqual([null, 'abc']);
  });
});
