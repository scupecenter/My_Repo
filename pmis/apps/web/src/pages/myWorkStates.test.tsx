import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { API_BASE } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { MyWork } from './MyWork';

/** My Work: each bucket shows its own loading and error state (a failed bucket never reads as an empty one). */
describe('My Work states', () => {
  it('the buckets load and show their rows', async () => {
    await signIn('pm');
    renderApp(<MyWork />, { route: '/my-work' });
    await waitFor(() => expect(screen.getByTestId('my-work-count-do_now')).toHaveTextContent('7'));
    expect(screen.queryByTestId('my-work-do_now-error')).not.toBeInTheDocument();
  });
  it('a failed bucket shows an error with a retry, the others still load', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/me/tasks`, ({ request }) => {
      const u = new URL(request.url);
      if (u.searchParams.get('bucket') === 'late') return HttpResponse.json({ type: 'x', title: 'Boom', status: 500, code: 'unknown' }, { status: 500 });
    }));
    renderApp(<MyWork />, { route: '/my-work' });
    expect(await screen.findByTestId('my-work-late-error', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByTestId('my-work-count-do_now')).toHaveTextContent('7');
  });
});
