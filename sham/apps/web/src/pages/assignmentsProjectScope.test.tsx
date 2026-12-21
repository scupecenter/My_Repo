import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { AssignDialog } from '@/components/AssignDialog';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Assignments } from './Assignments';
import { ProjectAuthoritySettings } from './settings/ProjectAuthority';

/** Project scope (12312): one project, several projects, or all; empty is refused; A and B stay independent. */
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const directory = {
  settings: { enabled: true, picker_after_login: false, switcher_visible: true, default_project_code: 'PA', allow_cross_project_links: false, portfolio_readonly: false, isolation: true, version: 1, updated_at: null },
  current_project_code: 'PA',
  projects: [
    { id: A, code: 'PA', name_en: 'Project A', name_ar: 'مشروع أ', is_active: true, is_member: true, is_default: true, site_count: 1 },
    { id: B, code: 'PB', name_en: 'Project B', name_ar: 'مشروع ب', is_active: true, is_member: true, is_default: false, site_count: 1 },
  ],
};
const row = (id: string, employee: string, project_ids: 'all' | string[]) => ({
  id, user: { id: `u-${employee}`, display_name: `Person ${employee}`, employee_id: employee },
  role: { id: 'r1', code: 'SITE_ENG', name_en: 'Site Engineer', name_ar: null },
  permission_level: 'entry', team: 'none', region_ids: 'all', module_keys: 'all', project_ids, member_project_ids: [A],
  profile_ids: [], is_primary: true, valid_from: '2026-12-01T00:00:00Z', valid_to: null,
  is_active_now: true, version: 1,
});

describe('assignment project scope (12312)', () => {
  beforeEach(async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    server.use(http.get(`${API_BASE}/projects`, () => HttpResponse.json(directory)));
  });

  it('Assignments column: project A row never shows B, and back', async () => {
    server.use(http.get(`${API_BASE}/assignments`, () => HttpResponse.json({
      items: [row('a1', '1001', [A]), row('a2', '1002', [B]), row('a3', '1003', 'all'), row('a4', '1004', [])],
      page: { total: 4, next_cursor: null },
    })));
    renderApp(<Assignments />);
    expect(await screen.findByTestId('assignment-projects-1001-SITE_ENG')).toHaveTextContent('Project A');
    expect(screen.getByTestId('assignment-projects-1001-SITE_ENG')).not.toHaveTextContent('Project B');
    expect(screen.getByTestId('assignment-projects-1002-SITE_ENG')).toHaveTextContent('Project B');
    expect(screen.getByTestId('assignment-projects-1002-SITE_ENG')).not.toHaveTextContent('Project A');
    expect(screen.getByTestId('assignment-projects-1003-SITE_ENG')).toHaveTextContent(/all/i);
    expect(screen.getByTestId('assignment-projects-1004-SITE_ENG')).toHaveTextContent(/no projects/i);
  });

  it('AssignDialog: current project preselected, empty refused, B alone and all are sent as project_ids', async () => {
    const bodies: { defaults: { project_ids: unknown } }[] = [];
    server.use(http.post(`${API_BASE}/assignments/bulk-assign`, async ({ request }) => {
      bodies.push((await request.json()) as { defaults: { project_ids: unknown } });
      return HttpResponse.json({
        bulk_action_id: 'b1', dry_run: true, done: [{ id: 'x1' }], skipped: [], failed: [],
        counts: { done: 1, skipped: 0, failed: 0, total: 1 }, partial: false,
      });
    }));
    renderApp(<AssignDialog open onClose={() => undefined} initialPeople={[{ id: 'u-1001', display_name: 'Person 1001', employee_id: '1001' }]} />);
    const dlg = await screen.findByTestId('assign-dialog');
    const u = userEvent.setup();
    await waitFor(() => expect(within(dlg).getByTestId('assign-role-select').querySelectorAll('option').length).toBeGreaterThan(3));
    await u.selectOptions(within(dlg).getByTestId('assign-role-select'), (within(dlg).getByTestId('assign-role-select').querySelectorAll('option')[3] as HTMLOptionElement).value);
    // Current project A is preselected; clearing it empties the scope and blocks the preview.
    const boxA = await within(dlg).findByTestId(`assign-projects-${A}`);
    await waitFor(() => expect(boxA).toBeChecked());
    await u.click(boxA);
    expect(await within(dlg).findByTestId('assign-projects-needed')).toBeInTheDocument();
    expect(within(dlg).getByTestId('assign-preview')).toBeDisabled();
    // Project B alone: independent of A.
    await u.click(within(dlg).getByTestId(`assign-projects-${B}`));
    expect(within(dlg).getByTestId('assign-preview')).toBeEnabled();
    await u.click(within(dlg).getByTestId('assign-preview'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].defaults.project_ids).toEqual([B]);
    // All projects.
    await u.click(within(dlg).getByTestId('assign-projects-all'));
    await u.click(within(dlg).getByTestId('assign-preview'));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1].defaults.project_ids).toBe('all');
    // 'all' is labelled as explicit portfolio delegation, never as a role privilege.
    expect(within(dlg).getByTestId('assign-projects-all').closest('label')).toHaveTextContent(/portfolio/i);
  });

  it('existing assignment: project scope is editable in Settings, empty refused, B sent alone', async () => {
    const bodies: { patch: { project_ids: unknown } }[] = [];
    server.use(
      http.get(`${API_BASE}/assignments`, () => HttpResponse.json({
        items: [row('a1', '1001', [A])], page: { total: 1, next_cursor: null },
      })),
      http.post(`${API_BASE}/assignments/bulk-update`, async ({ request }) => {
        bodies.push((await request.json()) as { patch: { project_ids: unknown } });
        return HttpResponse.json({ bulk_action_id: 'b2', dry_run: false, done: [{ id: 'a1' }], skipped: [], failed: [], counts: { done: 1, skipped: 0, failed: 0, total: 1 }, partial: false });
      }),
    );
    renderApp(<Assignments />);
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('assignment-edit-projects-1001-SITE_ENG'));
    const dlg = await screen.findByTestId('edit-projects-dialog');
    const boxA = await within(dlg).findByTestId(`edit-projects-${A}`);
    await waitFor(() => expect(boxA).toBeChecked());
    await u.click(boxA); // empty scope refused
    expect(await within(dlg).findByTestId('edit-projects-needed')).toBeInTheDocument();
    expect(within(dlg).getByTestId('edit-projects-dialog-submit')).toBeDisabled();
    await u.click(within(dlg).getByTestId(`edit-projects-${B}`));
    // Membership preview: B is named but the person is not a member of B, so it grants
    // nothing there until membership is added -- shown before saving.
    expect(await within(dlg).findByTestId('edit-projects-no-membership')).toHaveTextContent(/Project B/);
    // Widening (B added) needs explicit confirmation: submit stays disabled, and
    // cancelling the confirmation saves nothing.
    await u.type(within(dlg).getByTestId('edit-projects-dialog-reason'), 'move to project B');
    expect(within(dlg).getByTestId('edit-projects-dialog-submit')).toBeDisabled();
    expect(bodies).toHaveLength(0);
    await u.click(within(dlg).getByTestId('edit-projects-confirm-widen'));
    expect(within(dlg).getByTestId('edit-projects-dialog-submit')).toBeEnabled();
    await u.click(within(dlg).getByTestId('edit-projects-dialog-submit'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].patch.project_ids).toEqual([B]);
  });

  it('narrowing needs no widening confirmation; scope reflects after save', async () => {
    const bodies: { patch: { project_ids: unknown } }[] = [];
    let current: 'all' | string[] = [A, B];
    server.use(
      http.get(`${API_BASE}/assignments`, () => HttpResponse.json({
        items: [{ ...row('a1', '1001', current), member_project_ids: [A, B] }], page: { total: 1, next_cursor: null },
      })),
      http.post(`${API_BASE}/assignments/bulk-update`, async ({ request }) => {
        const body = (await request.json()) as { patch: { project_ids: string[] } };
        bodies.push(body); current = body.patch.project_ids;
        return HttpResponse.json({ bulk_action_id: 'b3', dry_run: false, done: [{ id: 'a1' }], skipped: [], failed: [], counts: { done: 1, skipped: 0, failed: 0, total: 1 }, partial: false });
      }),
    );
    renderApp(<Assignments />);
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('assignment-edit-projects-1001-SITE_ENG'));
    const dlg = await screen.findByTestId('edit-projects-dialog');
    await u.click(await within(dlg).findByTestId(`edit-projects-${B}`)); // narrow A+B -> A
    expect(within(dlg).queryByTestId('edit-projects-confirm-widen')).toBeNull();
    expect(within(dlg).queryByTestId('edit-projects-no-membership')).toBeNull();
    await u.type(within(dlg).getByTestId('edit-projects-dialog-reason'), 'narrow to A');
    await u.click(within(dlg).getByTestId('edit-projects-dialog-submit'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0].patch.project_ids).toEqual([A]);
    await waitFor(() => expect(screen.getByTestId('assignment-projects-1001-SITE_ENG')).toHaveTextContent('Project A'));
    expect(screen.getByTestId('assignment-projects-1001-SITE_ENG')).not.toHaveTextContent('Project B');
  });

  it('non-admin save is refused by the server (403) and nothing closes as saved', async () => {
    server.use(
      http.get(`${API_BASE}/assignments`, () => HttpResponse.json({
        items: [row('a1', '1001', [A])], page: { total: 1, next_cursor: null },
      })),
      http.post(`${API_BASE}/assignments/bulk-update`, () => HttpResponse.json(
        { code: 'action_forbidden', detail: 'You need edit on assignments.' }, { status: 403 })),
    );
    renderApp(<Assignments />);
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('assignment-edit-projects-1001-SITE_ENG'));
    const dlg = await screen.findByTestId('edit-projects-dialog');
    await u.click(await within(dlg).findByTestId(`edit-projects-${B}`));
    await u.click(within(dlg).getByTestId('edit-projects-confirm-widen'));
    await u.type(within(dlg).getByTestId('edit-projects-dialog-reason'), 'widen');
    await u.click(within(dlg).getByTestId('edit-projects-dialog-submit'));
    expect(await within(dlg).findByTestId('edit-projects-dialog-error')).toHaveTextContent(/not allowed/i);
    expect(screen.getByTestId('edit-projects-dialog')).toBeInTheDocument(); // still open: refused, not saved
  });

  it('Settings > Security > Project authority is an explicit home reusing the same screen', async () => {
    server.use(http.get(`${API_BASE}/assignments`, () => HttpResponse.json({
      items: [row('a1', '1001', [A])], page: { total: 1, next_cursor: null },
    })));
    renderApp(<ProjectAuthoritySettings />);
    expect(await screen.findByTestId('settings-project-authority')).toBeInTheDocument();
    expect(await screen.findByTestId('assignment-projects-1001-SITE_ENG')).toHaveTextContent('Project A');
  });
});
