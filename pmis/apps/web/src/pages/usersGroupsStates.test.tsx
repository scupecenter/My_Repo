import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { useUsers } from '@/api/admin';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Groups } from './Groups';
import { Users } from './Users';

/** Users/Groups audit: lists show loading and error states, and group membership changes refresh the user readers. */
describe('users and groups screens: states and refresh', () => {
  it('the users list shows an error state (not a blank table) when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/users`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })));
    renderApp(<Users />);
    await screen.findByTestId('users-loading-error');
  });

  it('the groups list shows an error state (not a blank list) when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/groups`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })));
    renderApp(<Groups />);
    await screen.findByTestId('groups-loading-error');
  });

  it('the group detail shows an error state when its read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/groups/:id`, ({ params }) => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })));
    renderApp(<Groups />);
    await screen.findByTestId('group-detail-loading-error');
  });

  it('removing a group member refreshes the users readers too (membership changes effective access)', async () => {
    await signIn('pm'); await api.post('/__mock/step-up');
    const u = userEvent.setup();
    let usersReads = 0;
    server.use(http.get(`${API_BASE}/users`, () => { usersReads += 1; return HttpResponse.json({ items: [], page: { limit: 200, next_cursor: null, total: 0 } }); }));
    const Probe = () => { useUsers({ q: '', status: '', role_id: '' }); return null; };
    renderApp(<><Groups /><Probe /></>);
    const remove = (await screen.findAllByTestId(/^member-remove-/))[0]!;
    expect(usersReads).toBe(1);
    await u.click(remove);
    await u.type(await screen.findByTestId('remove-dialog-reason'), 'Left the team');
    await u.click(screen.getByTestId('remove-dialog-submit'));
    await waitFor(() => expect(usersReads).toBeGreaterThanOrEqual(2));
  });
});
