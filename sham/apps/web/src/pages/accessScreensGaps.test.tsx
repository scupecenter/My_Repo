import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { useUsers } from '@/api/admin';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { AccessRequestsPanel } from '@/components/AccessRequestsPanel';
import { Profiles } from './Profiles';
import { Roles } from './Roles';

/** Access screens audit: roles mutations refresh their readers, and the access lists show a real error state. */
describe('access screens: refresh and states', () => {
  it('editing a role refreshes the roles list AND the readers that embed role names (users/user/assignments)', async () => {
    await signIn('pm'); await api.post('/__mock/step-up');
    const u = userEvent.setup();
    let usersReads = 0;
    server.use(http.get(`${API_BASE}/users`, () => { usersReads += 1; return HttpResponse.json({ items: [], page: { limit: 200, next_cursor: null, total: 0 } }); }));
    const Probe = () => { useUsers({ q: '', status: '', role_id: '' }); return null; };
    renderApp(<><Roles /><Probe /></>);
    await screen.findByTestId('roles-list');
    await screen.findByTestId('role-edit-project_manager');
    expect(usersReads).toBe(1);
    await u.click(screen.getByTestId('role-edit-project_manager'));
    const name = await screen.findByTestId('role-name-en');
    await u.clear(name);
    await u.type(name, 'Project Manager Plus');
    await u.type(screen.getByTestId('role-dialog-reason'), 'Rename the role');
    await u.click(screen.getByTestId('role-dialog-submit'));
    await screen.findByText('Project Manager Plus');
    await waitFor(() => expect(usersReads).toBeGreaterThanOrEqual(2));
  });

  it('the profiles list shows an error state (not a blank table) when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/permission-profiles`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })));
    renderApp(<Profiles />);
    await screen.findByTestId('profiles-loading-error');
  });

  it('the access-requests panel shows an error state (not silence) when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/access-requests`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })));
    renderApp(<AccessRequestsPanel />);
    await screen.findByTestId('access-requests-error');
  });
});
