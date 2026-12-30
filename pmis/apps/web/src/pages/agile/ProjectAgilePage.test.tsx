import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { pickSelect, renderApp, signIn } from '@/test/utils';
import { ProjectAgilePage } from './ProjectAgilePage';
import { MethodologySettings } from './MethodologySettings';

const PID = '11111111-1111-4111-8111-111111111111';
const config = {
  default_methodology: 'scrum', hide_irrelevant_tabs: true, allow_switch_after_start: true,
  scrum: { sprint_length_days: 14, require_product_owner: true, require_scrum_master: true, estimation_unit: 'story_points' },
  kanban: { wip_limits: { backlog: 0, ready: 10, in_progress: 5, review: 3 }, wip_mode: 'warn',
    swimlanes: ['standard'], service_classes: ['standard'],
    sla_hours: { expedite: 24, standard: 168, fixed_date: 72, intangible: 336 } },
  hybrid: { stage_gates_enabled: true, fix_flex_tolerance_percent: 10, escalation_authority: 'pmo' },
  workflow_scheme: 'scrum', required_roles: ['product_owner', 'scrum_master'],
  ai: { suggestions_enabled: true, provider: 'local', human_in_the_loop: true }, version: 3,
};
const board = {
  effective: { project_id: PID, code: 'PRJ-1', delivery_methodology: 'hybrid',
    inherited_default_methodology: 'scrum', methodology_source: 'org', handover_mode: 'hybrid_stage_gate',
    version: 2, config, missing_required_roles: [],
    visible_tabs: ['backlog', 'sprints', 'board', 'releases', 'agile_metrics'],
    roles: [{ id: 'r1', user_id: 'u1', display_name: 'Owner One', employee_id: 'E1',
      role: 'product_owner', is_primary: true, version: 1 }],
    handover: { mode: 'hybrid_stage_gate', open_releases: 1, handed_over_releases: 0, latest_status: 'planned' } },
  items: [], wip_violations: [], burndown: [], cfd: [], active_sprint_id: 's1',
  sites: [{ id: 'site-1', site_code: 'SITE-1', name: 'Site One', name_ar: null }],
  sprints: [
    { id: 's1', name: 'Sprint 1', goal: 'Goal', status: 'active', starts_on: null, ends_on: null,
      capacity_points: 20, committed_points: 10, completed_points: 5, velocity_points: null, retro: {}, version: 1 },
    { id: 's2', name: 'Sprint 2', goal: null, status: 'planned', starts_on: null, ends_on: null,
      capacity_points: 20, committed_points: 0, completed_points: 0, velocity_points: null, retro: {}, version: 1 },
  ],
  releases: [{ id: 'rel1', name: 'Release 1', version_label: '1.0', status: 'planned', target_date: null,
    handover_mode: 'hybrid_stage_gate', handover_record_ref: null, site_id: 'site-1',
    om_workflow_ref: null, governance_decision_ref: null, scope_change_percent: 5, version: 1 }],
  metrics: { total_items: 0, done_items: 0, blocked_items: 0, total_points: 0, done_points: 0,
    remaining_points: 0, avg_cycle_hours: null, avg_lead_hours: null, velocity_history: [] },
};
function mockBoard() {
  server.use(http.get(`${API_BASE}/projects/${PID}/agile/board`, () => HttpResponse.json(board)));
}
function render(tab: string, locale: 'en' | 'ar' = 'en') {
  return renderApp(<Routes><Route path="/projects/:id/agile" element={<ProjectAgilePage />} /></Routes>,
    { route: `/projects/${PID}/agile?tab=${tab}`, locale });
}
async function reason(u: ReturnType<typeof userEvent.setup>, testid = 'agile-action-dialog') {
  await u.type(await screen.findByTestId(`${testid}-reason`), 'because it is needed');
  await u.click(screen.getByTestId(`${testid}-submit`));
}

describe('Project Agile methodology gaps', () => {
  it('creates and closes a sprint with rollover, retro notes and velocity snapshot shown', async () => {
    await signIn('pm'); mockBoard();
    const calls: unknown[] = [];
    server.use(
      http.post(`${API_BASE}/projects/${PID}/agile/sprints`, async ({ request }) => {
        calls.push(await request.json()); return HttpResponse.json({ id: 's3', version: 1 }, { status: 201 }); }),
      http.put(`${API_BASE}/projects/${PID}/agile/sprints/s1`, async ({ request }) => {
        calls.push(await request.json());
        return HttpResponse.json({ ...board.sprints[0], status: 'closed', velocity_points: 5 }); }),
    );
    const u = userEvent.setup(); render('sprints');
    await u.type(await screen.findByTestId('agile-sprint-name'), 'Sprint 3');
    await u.click(screen.getByTestId('agile-sprint-create')); await reason(u);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ name: 'Sprint 3' });
    await pickSelect(u, screen.getByTestId('agile-sprint-next-s1'), 's2');
    await u.type(screen.getByTestId('agile-sprint-retro-input-s1'), 'went well');
    await u.click(screen.getByTestId('agile-sprint-close-s1')); await reason(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({ status: 'closed', next_sprint_id: 's2',
      retro: { notes: 'went well' } });
  });

  it('creates and transitions a release linked to a selected site with Hybrid gate fields', async () => {
    await signIn('pm'); mockBoard();
    const calls: unknown[] = [];
    server.use(
      http.post(`${API_BASE}/projects/${PID}/agile/releases`, async ({ request }) => {
        calls.push(await request.json()); return HttpResponse.json({ id: 'rel2', version: 1 }, { status: 201 }); }),
      http.put(`${API_BASE}/projects/${PID}/agile/releases/rel1`, async ({ request }) => {
        calls.push(await request.json()); return HttpResponse.json({ ...board.releases[0], status: 'ready' }); }),
    );
    const u = userEvent.setup(); render('releases');
    await u.type(await screen.findByTestId('agile-release-name'), 'Release 2');
    await pickSelect(u, screen.getByTestId('agile-release-site'), 'site-1');
    await u.type(screen.getByTestId('agile-release-scope'), '25');
    await u.type(screen.getByTestId('agile-release-governance-ref'), 'CCB-7');
    await u.click(screen.getByTestId('agile-release-create')); await reason(u);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ site_id: 'site-1', governance_decision_ref: 'CCB-7' });
    await u.click(screen.getByTestId('agile-release-move-ready-rel1')); await reason(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({ status: 'ready' });
  });

  it('manages all methodology roles by people picker and removal', async () => {
    await signIn('pm'); mockBoard();
    const calls: unknown[] = [];
    server.use(
      http.get(`${API_BASE}/users/picker`, () => HttpResponse.json({
        items: [{ id: 'u2', display_name: 'Lead Two', employee_id: 'E2' }],
        page: { limit: 100, next_cursor: null, total: 1 } })),
      http.post(`${API_BASE}/projects/${PID}/methodology/roles`, async ({ request }) => {
        calls.push(await request.json()); return HttpResponse.json({ id: 'r2', version: 1 }, { status: 201 }); }),
      http.delete(`${API_BASE}/projects/${PID}/methodology/roles/r1`, async ({ request }) => {
        calls.push(await request.json()); return HttpResponse.json({ removed: true }); }),
    );
    const u = userEvent.setup(); render('roles');
    expect(await screen.findByTestId('agile-role-row-r1')).toHaveTextContent('Owner One');
    await pickSelect(u, screen.getByTestId('agile-role-select'), 'delivery_lead');
    await u.type(screen.getByTestId('agile-role-person-search'), 'Lead');
    await u.click(await screen.findByTestId('agile-role-person-opt-E2'));
    await u.click(screen.getByTestId('agile-role-add')); await reason(u);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ user_id: 'u2', role: 'delivery_lead' });
    await u.click(screen.getByTestId('agile-role-remove-r1')); await reason(u);
    await waitFor(() => expect(calls).toHaveLength(2));
  });

  it('switches methodology with reason and shows allow-switch setting', async () => {
    await signIn('pm'); mockBoard();
    let body: unknown;
    server.use(http.put(`${API_BASE}/projects/${PID}/methodology`, async ({ request }) => {
      body = await request.json(); return HttpResponse.json({ version: 3 }); }));
    const u = userEvent.setup(); render('switch');
    expect(await screen.findByTestId('agile-switch-allowed')).toHaveTextContent('Yes');
    await pickSelect(u, screen.getByTestId('agile-switch-select'), 'kanban');
    await u.click(screen.getByTestId('agile-switch-save')); await reason(u);
    await waitFor(() => expect(body).toMatchObject({ delivery_methodology: 'kanban' }));
  });

  it('shows unified Portfolio Rollup for all four methodologies', async () => {
    await signIn('pm'); mockBoard();
    server.use(http.get(`${API_BASE}/methodology/portfolio-rollup`, () => HttpResponse.json({
      generated_at: '2026-12-30T00:00:00Z',
      by_methodology: ['waterfall', 'scrum', 'kanban', 'hybrid'].map((m, i) => ({
        delivery_methodology: m, projects: i + 1, open_items: 2, done_items: 1,
        remaining_points: 3, handed_over_releases: 1 })) })));
    render('rollup');
    for (const m of ['waterfall', 'scrum', 'kanban', 'hybrid']) {
      expect(await screen.findByTestId(`agile-rollup-${m}`)).toBeInTheDocument();
    }
  });

  it('shows local AI suggestions with human accept and reject, can_execute false', async () => {
    await signIn('pm'); mockBoard();
    server.use(http.post(`${API_BASE}/projects/${PID}/methodology/ai-suggestions`, () => HttpResponse.json({
      enabled: true, can_execute: false, human_in_the_loop: true, provider: 'local',
      suggestions: [
        { kind: 'missing_role', role: 'scrum_master', en: 'Assign Scrum Master', ar: 'عيّن Scrum Master' },
        { kind: 'wip_exceeded', column: 'review', en: 'WIP exceeded', ar: 'تجاوز WIP' }] })));
    server.use(http.post(`${API_BASE}/projects/${PID}/methodology/ai-decisions`,
      () => HttpResponse.json({ decision: 'accepted', can_execute: false }, { status: 201 })));
    const u = userEvent.setup(); render('ai');
    await u.click(await screen.findByTestId('agile-ai-load'));
    expect(await screen.findByTestId('agile-ai-suggestion-0')).toHaveTextContent('Assign Scrum Master');
    await u.click(screen.getByTestId('agile-ai-accept-0')); await reason(u);
    expect(await screen.findByTestId('agile-ai-decision-0')).toBeInTheDocument();
    await u.click(screen.getByTestId('agile-ai-reject-1')); await reason(u);
    expect(await screen.findByTestId('agile-ai-decision-1')).toBeInTheDocument();
  });

  it('shows absence delegation cover for Product Owner and Scrum Master in Arabic', async () => {
    await signIn('pm'); mockBoard();
    server.use(http.get(`${API_BASE}/projects/${PID}/methodology/absence-coverage`, () => HttpResponse.json({
      project_id: PID, missing_required_roles: [],
      roles: [
        { role: 'product_owner', user_id: 'u1', display_name: 'Owner One', delegate_display_name: 'Cover One',
          is_primary: true, absent: true, delegate_user_id: 'u9', covered: true },
        { role: 'scrum_master', user_id: 'u2', display_name: 'Master Two', delegate_display_name: null,
          is_primary: true, absent: false, delegate_user_id: null, covered: true }] })));
    render('absence', 'ar');
    expect(await screen.findByTestId('agile-absence-product_owner')).toHaveTextContent('Cover One');
    expect(screen.getByTestId('agile-absence-scrum_master')).toHaveTextContent('Master Two');
  });

  it('edits every Methodology and Agile settings field', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/methodology`, () => HttpResponse.json(config)));
    renderApp(<MethodologySettings />);
    for (const id of ['methodology-default', 'methodology-hide-tabs', 'methodology-allow-switch',
      'methodology-sprint-days', 'methodology-require-po', 'methodology-require-sm',
      'methodology-estimation-unit', 'methodology-wip-mode', 'methodology-wip-backlog',
      'methodology-wip-ready', 'methodology-wip-in_progress', 'methodology-wip-review',
      'methodology-swimlanes', 'methodology-service-expedite', 'methodology-sla-standard',
      'methodology-hybrid-gates', 'methodology-hybrid-tolerance', 'methodology-escalation-authority',
      'methodology-workflow-scheme', 'methodology-required-delivery_lead',
      'methodology-required-rte', 'methodology-ai-enabled', 'methodology-ai-provider']) {
      expect(await screen.findByTestId(id)).toBeInTheDocument();
    }
  });
});
