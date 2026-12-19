import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Departments } from './Departments';
import { Roles } from './Roles';

// Links and relations gaps 23, 24 and 38: a role or department aimed at by an announcement shows how many (announcement_count), and shows nothing when it is 0.
describe('announcement uses on the role and department screens', () => {
  it('shows the announcement count beside the assignments of a role, only when it is above zero', async () => {
    await signIn('pm'); await api.post('/__mock/step-up');
    const base = { description_en: null, description_ar: null, default_profile_id: null, default_region_ids: 'all', default_module_keys: 'all', can_hold_matrix_levels: true, capabilities: [], dashboard_tabs: ['cw', 'pmo', 'te'], hide_messages_inbox: false, is_active: true, active_assignment_count: 0, version: 1 };
    server.use(http.get(`${API_BASE}/roles`, () => HttpResponse.json({ items: [
      { ...base, id: 'a0000000-0000-4000-8000-0000000000a1', code: 'ANN_USED', name_en: 'Used', name_ar: null, announcement_count: 2, task_count: 3, staff_visibility_count: 1 },
      { ...base, id: 'a0000000-0000-4000-8000-0000000000a2', code: 'ANN_FREE', name_en: 'Free', name_ar: null, announcement_count: 0, task_count: 0, staff_visibility_count: 0 },
    ] })));
    renderApp(<Roles />);
    const list = await screen.findByTestId('roles-list');
    await waitFor(() => expect(within(list).getByTestId('role-ann-ANN_USED')).toHaveTextContent('Announcements: 2'));
    expect(within(list).getByTestId('role-tasks-ANN_USED')).toHaveTextContent('Tasks waiting: 3');
    expect(within(list).getByTestId('role-vis-ANN_USED')).toHaveTextContent('Registry visibility: 1');
    expect(within(list).queryByTestId('role-vis-ANN_FREE')).toBeNull();
    expect(within(list).queryByTestId('role-ann-ANN_FREE')).toBeNull();
    expect(within(list).queryByTestId('role-tasks-ANN_FREE')).toBeNull();
  });

  it('shows the announcement count of a department, only when it is above zero', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/departments`, () => HttpResponse.json({ items: [
      { id: 'a0000000-0000-4000-8000-0000000000b1', code: 'OPS', name_en: 'Operations', name_ar: null, is_active: true, member_count: 3, announcement_count: 1 },
      { id: 'a0000000-0000-4000-8000-0000000000b2', code: 'FIN', name_en: 'Finance', name_ar: null, is_active: true, member_count: 1, announcement_count: 0 },
    ] })));
    renderApp(<Departments />);
    const list = await screen.findByTestId('dept-list');
    await waitFor(() => expect(within(list).getByTestId('dept-ann-OPS')).toHaveTextContent('Announcements: 1'));
    expect(within(list).queryByTestId('dept-ann-FIN')).toBeNull();
  });
});
