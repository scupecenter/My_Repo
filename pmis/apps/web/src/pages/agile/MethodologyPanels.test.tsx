import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import type { AgileItem } from '@/api/methodology';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { agingBuckets, agingDays, cfdSeries, throughputByWeek } from './MethodologyPanels';
import { ProjectAgilePage } from './ProjectAgilePage';

const PID = '11111111-1111-4111-8111-111111111111';
const item = (patch: Partial<AgileItem>): AgileItem => ({
  id: 'i1', project_id: PID, sprint_id: null, release_id: null, kind: 'story',
  title: 'Item', status: 'in_progress', priority: 'high', story_points: 3,
  assignee_id: null, board_column: 'in_progress', swimlane: 'standard',
  service_class: 'expedite', rank: 1, due_at: null, description: null,
  estimate_hours: null, acceptance_criteria: 'AC',
  dor_checked: [], dod_checked: [], delivery_track: 'agile', rollup_weight: 1,
  created_at: '2026-12-01T00:00:00Z',
  started_at: '2026-12-20T00:00:00Z', completed_at: null, version: 1, ...patch,
});
const config = {
  default_methodology: 'hybrid', hide_irrelevant_tabs: true, allow_switch_after_start: true,
  scrum: { sprint_length_days: 14, require_product_owner: true,
    require_scrum_master: true, estimation_unit: 'story_points',
    require_sprint_goal: true, capacity_mode: 'warn', velocity_window: 3,
    dor: { mode: 'block', require_estimate: true, require_assignee: false,
      require_acceptance_criteria: true, checklist: ['acceptance_criteria_defined'] },
    dod: { mode: 'block', require_acceptance_criteria: true,
      require_no_open_children: true, checklist: ['reviewed'] } },
  kanban: { wip_limits: { backlog: 0, ready: 10, in_progress: 5, review: 3 },
    wip_mode: 'warn', swimlanes: ['standard'], service_classes: ['expedite', 'standard'],
    sla_hours: { expedite: 24, standard: 168, fixed_date: 72, intangible: 336 } },
  hybrid: { stage_gates_enabled: true, fix_flex_tolerance_percent: 10,
    escalation_authority: 'steering_committee' },
  workflow_scheme: 'hybrid_stage_gate', required_roles: ['product_owner'],
  ai: { suggestions_enabled: true, provider: 'local', human_in_the_loop: true }, version: 3,
};
const board = {
  effective: { project_id: PID, code: 'PRJ-1', delivery_methodology: 'hybrid',
    inherited_default_methodology: 'hybrid', methodology_source: 'org',
    handover_mode: 'hybrid_stage_gate', version: 2, config, missing_required_roles: [],
    visible_tabs: ['backlog', 'sprints', 'board', 'releases', 'agile_metrics'],
    roles: [], handover: { mode: 'hybrid_stage_gate', open_releases: 1,
      handed_over_releases: 0, latest_status: 'planned' },
    agile_board_config: {
      ceremonies: { daily: { cadence_days: 1, duration_minutes: 15,
        last_held_on: '2026-12-29', notes: 'ok' } },
      definition_of_done: ['Tests pass'], definition_of_ready: ['Estimated'] } },
  items: [item({}),
    item({ id: 'i2', title: 'Done one', status: 'done', board_column: 'done',
      completed_at: '2026-12-28T00:00:00Z' }),
    item({ id: 'i3', title: 'Unestimated', status: 'backlog', board_column: 'backlog',
      story_points: null, service_class: 'standard' })],
  wip_violations: [], active_sprint_id: 's1', sites: [],
  burndown: [{ day: '2026-12-29', remaining_points: 6, done_points: 3 },
    { day: '2026-12-30', remaining_points: 3, done_points: 6 }],
  cfd: [{ day: '2026-12-29', backlog: 1, ready: 0, in_progress: 2, review: 0, blocked: 0, done: 1, total: 4 },
    { day: '2026-12-30', backlog: 0, ready: 0, in_progress: 1, review: 0, blocked: 0, done: 2, total: 3 }],
  flow_metrics: { window_days: 30,
    lead_cycle: { done_items: 1, avg_lead_hours: 96, median_lead_hours: 90, p85_lead_hours: 120,
      avg_cycle_hours: 48, median_cycle_hours: 40, p85_cycle_hours: 60 },
    throughput: { window_days: 30, done_in_window: 1, avg_per_day: 0.03, by_day: [] },
    wip_by_column: [], aging_wip: [{ work_item_id: 'i1', title: 'Item', status: 'in_progress',
      board_column: 'in_progress', service_class: 'expedite', age_hours: 240,
      sla_hours: 24, sla_breached: true, aging_warn: true }],
    service_classes: [], velocity: { window: 3, avg_velocity_points: 10, history: [] },
    active_sprint_capacity: { sprint_id: 's1', name: 'Sprint 1', goal: 'Goal',
      capacity_points: 20, committed_points: 25, done_points: 5,
      utilization_percent: 125, over_capacity: true } },
  hybrid_rollup: { auto_rollup: true, agile_track_weight_percent: 50,
    combined_progress_percent: 40,
    agile_track: { total_weight: 3, done_weight: 1, progress_percent: 33, items: 3, done_items: 1 },
    stage_gate_track: { total_weight: 10, done_weight: 5, progress_percent: 50,
      wbs_nodes: 4, task_instances: 6, linked_excluded_from_track: 1 },
    links: [{ work_item_id: 'i1', title: 'Item', status: 'in_progress',
      wbs_code: 'WBS-1', task_state: null }] },
  sprints: [{ id: 's1', name: 'Sprint 1', goal: 'Goal', status: 'active',
    starts_on: null, ends_on: null, capacity_points: 20, committed_points: 25,
    completed_points: 5, velocity_points: null, retro: {}, version: 1 }],
  releases: [{ id: 'rel1', name: 'Release 1', version_label: '1.0', status: 'planned',
    target_date: null, handover_mode: 'hybrid_stage_gate', handover_record_ref: null,
    site_id: null, om_workflow_ref: null, governance_decision_ref: 'CCB-7',
    scope_change_percent: 25, version: 1 }],
  metrics: { total_items: 3, done_items: 1, blocked_items: 0, total_points: 6,
    done_points: 3, remaining_points: 3, avg_cycle_hours: 48, avg_lead_hours: 96,
    velocity_history: [{ sprint_id: 's0', name: 'Sprint 0', velocity_points: 10 }] },
};
function mockBoard(patch: Record<string, unknown> = {}) {
  server.use(http.get(`${API_BASE}/projects/${PID}/agile/board`,
    () => HttpResponse.json({ ...board, ...patch })));
}
function render(tab: string) {
  return renderApp(<Routes><Route path="/projects/:id/agile" element={<ProjectAgilePage />} /></Routes>,
    { route: `/projects/${PID}/agile?tab=${tab}` });
}

describe('methodology flow helpers', () => {
  it('derives aging, buckets, throughput and CFD from real board fields', () => {
    const now = Date.parse('2026-12-30T00:00:00Z');
    expect(agingDays(item({}), now)).toBe(10);
    expect(agingBuckets([item({}), item({ id: 'x', status: 'done' })], now))
      .toEqual([0, 1, 0, 0]);
    expect(throughputByWeek([item({ completed_at: '2026-12-28T00:00:00Z' })]))
      .toEqual([{ week: '2026-12-28', done: 1 }]);
    expect(cfdSeries(board.cfd)[0]).toMatchObject({ day: '2026-12-29', total: 4 });
    expect(cfdSeries(board.cfd)[0].byStatus.in_progress).toBe(2);
  });
});

describe('methodology panels', () => {
  it('shows the five ceremonies and saves one through agile_board_config', async () => {
    await signIn('pm'); mockBoard();
    let body: unknown;
    server.use(http.put(`${API_BASE}/projects/${PID}/methodology`, async ({ request }) => {
      body = await request.json(); return HttpResponse.json({ version: 3 }); }));
    const u = userEvent.setup(); render('ceremonies');
    for (const c of ['planning', 'daily', 'refinement', 'review', 'retro']) {
      expect(await screen.findByTestId(`agile-ceremony-${c}`)).toBeInTheDocument();
    }
    await u.clear(screen.getByTestId('agile-ceremony-daily-duration'));
    await u.type(screen.getByTestId('agile-ceremony-daily-duration'), '20');
    await u.click(screen.getByTestId('agile-ceremony-daily-save'));
    await u.type(await screen.findByTestId('agile-action-dialog-reason'), 'tune daily');
    await u.click(screen.getByTestId('agile-action-dialog-submit'));
    await waitFor(() => expect(body).toMatchObject({
      agile_board_config: { ceremonies: { daily: { duration_minutes: 20 } },
        definition_of_done: ['Tests pass'] } }));
  });

  it('shows DoD/DoR and unestimated backlog, and saves DoD', async () => {
    await signIn('pm'); mockBoard();
    let body: unknown;
    server.use(http.put(`${API_BASE}/projects/${PID}/methodology`, async ({ request }) => {
      body = await request.json(); return HttpResponse.json({ version: 3 }); }));
    const u = userEvent.setup(); render('definitions');
    expect(await screen.findByTestId('agile-dor-unestimated')).toHaveTextContent('Unestimated');
    expect(screen.getByTestId('agile-dod')).toHaveTextContent('Tests pass');
    await u.type(screen.getByTestId('agile-dod-input'), '\nDocs updated');
    await u.click(screen.getByTestId('agile-dod-save'));
    await u.type(await screen.findByTestId('agile-action-dialog-reason'), 'extend dod');
    await u.click(screen.getByTestId('agile-action-dialog-submit'));
    await waitFor(() => expect(body).toMatchObject({
      agile_board_config: { definition_of_done: ['Tests pass', 'Docs updated'] } }));
  });

  it('renders CFD, aging, throughput, classes, SLA and velocity forecast in metrics', async () => {
    await signIn('pm'); mockBoard(); render('agile_metrics');
    expect(await screen.findByTestId('agile-cfd-2026-12-29')).toHaveTextContent('2');
    expect(screen.getByTestId('agile-throughput')).toHaveTextContent('2026-12-28');
    expect(screen.getByTestId('agile-service-classes')).toHaveTextContent('Expedite');
    expect(screen.getByTestId('agile-sla-breaches')).toHaveTextContent('Item');
    expect(screen.getByTestId('agile-velocity-forecast')).toHaveTextContent('10.0');
    expect(screen.getByTestId('agile-burndown')).toHaveTextContent('2026-12-30');
  });

  it('renders the unified Hybrid screen with tolerance escalation', async () => {
    await signIn('pm'); mockBoard(); render('hybrid');
    expect(await screen.findByTestId('agile-hybrid-fix')).toHaveTextContent('Steering Committee');
    expect(screen.getByTestId('agile-hybrid-release-rel1')).toHaveTextContent('CCB-7');
    expect(screen.getByTestId('agile-hybrid-flex')).toHaveTextContent('Goal');
    expect(screen.getByTestId('agile-hybrid-rollup')).toHaveTextContent('40');
    expect(screen.getByTestId('agile-hybrid-links')).toHaveTextContent('WBS-1');
  });

  it('hides irrelevant extra tabs per methodology when the setting is on', async () => {
    await signIn('pm');
    mockBoard({ effective: { ...board.effective, delivery_methodology: 'kanban',
      visible_tabs: ['backlog', 'board', 'releases', 'agile_metrics'] } });
    render('board');
    expect(await screen.findByTestId('agile-tab-board')).toBeInTheDocument();
    expect(screen.queryByTestId('agile-tab-ceremonies')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agile-tab-hybrid')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agile-tab-absence')).not.toBeInTheDocument();
    expect(screen.getByTestId('agile-card-meta-i1')).toHaveTextContent('Expedite');
  });
});
