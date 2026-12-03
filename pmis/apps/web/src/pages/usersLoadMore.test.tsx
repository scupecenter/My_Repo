import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Users } from './Users';

const user = (n: number) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, employee_id: `E${n}`, display_name: `Person ${n}`, display_name_ar: null, email: `p${n}@example.test`, status: 'active', department: null, flags: {} });

/** A list longer than one page is not cut off silently: the count says so and "Show more" fetches the next page by cursor. */
describe('Users list paging', () => {
  beforeEach(async () => { await signIn('pm'); });

  it('shows N of total, and Show more adds the next page', async () => {
    const seen: (string | null)[] = [];
    server.use(http.get(`${API_BASE}/users`, ({ request }) => {
      const c = new URL(request.url).searchParams.get('cursor');
      seen.push(c);
      return HttpResponse.json(c
        ? { items: [user(3)], page: { limit: 200, next_cursor: null, total: 3 } }
        : { items: [user(1), user(2)], page: { limit: 200, next_cursor: 'abc', total: 3 } });
    }));
    const u = userEvent.setup();
    renderApp(<Users />);
    await waitFor(() => expect(screen.getByTestId('users-count')).toHaveTextContent('2 of 3 users shown'));
    await u.click(screen.getByTestId('users-more'));
    expect(await screen.findByTestId('user-open-E3')).toBeInTheDocument();
    expect(screen.getByTestId('users-count')).toHaveTextContent('3 users');
    expect(screen.queryByTestId('users-more')).toBeNull();
    expect(seen).toEqual([null, 'abc']);
  });
});
