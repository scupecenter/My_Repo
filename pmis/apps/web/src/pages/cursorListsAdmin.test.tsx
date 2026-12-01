import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { InvitationsTab } from '@/components/InvitationsTab';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Users } from './Users';

/* SUP-53, second batch: the admin and site-draft lists read in pages of 200 and show a Load more bar. */

const user = (n: number) => ({ id: `98000000-0000-4000-8000-${String(n).padStart(12, '0')}`, employee_id: `E${n}`, display_name: `Person ${n}`, email: `p${n}@example.test`, status: 'active', assignments: [], roles: [] });
const inv = (n: number) => ({
  id: `97000000-0000-4000-8000-${String(n).padStart(12, '0')}`, email: `i${n}@example.test`, display_name: `Invitee ${n}`, employee_id: null, phone: null, status: 'pending', assignments: [], elevated: false, invited_by: { id: 'u1', name: 'Admin' },
  expires_at: '2026-12-30T10:00:00Z', created_at: '2026-12-01T10:00:00Z', last_sent_at: '2026-12-01T10:00:00Z', send_count: 1,
});

describe('admin lists read in pages', () => {
  it('Users asks for 200, loads the next page on request and keeps the first rows', async () => {
    const calls: { limit: string | null; cursor: string | null }[] = [];
    server.use(http.get(`${API_BASE}/users`, ({ request }) => {
      const u = new URL(request.url); const second = u.searchParams.get('cursor') === 'c2';
      calls.push({ limit: u.searchParams.get('limit'), cursor: u.searchParams.get('cursor') });
      return HttpResponse.json({ items: second ? [user(3)] : [user(1), user(2)], page: { limit: 200, next_cursor: second ? null : 'c2' } });
    }));
    await signIn('pm');
    renderApp(<Users />);
    await screen.findByTestId('user-open-E1');
    expect(calls[0]).toEqual({ limit: '200', cursor: null });
    expect(screen.queryByTestId('user-open-E3')).toBeNull();
    expect(screen.getByTestId('users-more-count')).toHaveTextContent('More are available');
    await userEvent.click(screen.getByTestId('users-more'));
    await screen.findByTestId('user-open-E3');
    expect(calls[1]).toEqual({ limit: '200', cursor: 'c2' });
    expect(screen.getByTestId('user-open-E1')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('users-more')).toBeNull());
    expect(screen.getByTestId('users-more-count')).toHaveTextContent('Showing all 3');
  });

  it('Invitations loads the next page on request', async () => {
    const calls: (string | null)[] = [];
    server.use(http.get(`${API_BASE}/users/invitations`, ({ request }) => {
      const u = new URL(request.url); const second = u.searchParams.get('cursor') === 'c2';
      calls.push(u.searchParams.get('cursor'));
      return HttpResponse.json({ items: second ? [inv(3)] : [inv(1), inv(2)], page: { limit: 200, next_cursor: second ? null : 'c2' } });
    }));
    await signIn('pm');
    renderApp(<InvitationsTab />);
    await screen.findByText('Invitee 1');
    expect(screen.queryByText('Invitee 3')).toBeNull();
    await userEvent.click(screen.getByTestId('invitations-more'));
    await screen.findByText('Invitee 3');
    expect(calls).toEqual([null, 'c2']);
    expect(screen.getByText('Invitee 1')).toBeInTheDocument();
  });
});
