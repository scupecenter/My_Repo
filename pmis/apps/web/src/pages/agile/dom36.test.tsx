import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ProjectAgilePage } from './ProjectAgilePage';

/** DOM-36: sprint creation proposes 4 ceremony meetings from cadence
 * settings, a released release opens its PAC batch + custody, and the
 * methodology switch dialog shows the refusal reason + settings link. */
const PID = '44444444-4444-4444-8444-444444444444';
const config = {
  default_methodology: 'scrum', hide_irrelevant_tabs: true, allow_switch_after_start: false,
  scrum: { sprint_length_days: 14, require_product_owner: true, require_scrum_master: true, estimation_unit: 'story_points' },
  kanban: { wip_limits: { backlog: 0, ready: 10, in_progress: 5, review: 3 }, wip_mode: 'warn',
    swimlanes: ['standard'], service_classes: ['standard'],
    sla_hours: { expedite: 24, standard: 168, fixed_date: 72, intangible: 336 } },
  hybrid: { stage_gates_enabled: true, fix_flex_tolerance_percent: 10, escalation_authority: 'pmo' },
  workflow_scheme: 'scrum', required_roles: [],
  ai: { suggestions_enabled: true, provider: 'local', human_in_the_loop: true }, version: 3,
};
const board = {
  effective: { project_id: PID, code: 'PRJ-1', delivery_methodology: 'scrum',
    inherited_default_methodology: 'scrum', methodology_source: 'project', handover_mode: 'agile_release',
    version: 2, config, missing_required_roles: [],
    visible_tabs: ['backlog', 'sprints', 'board', 'releases', 'agile_metrics'],
    agile_board_config: { ceremonies: {
      planning: { cadence_days: 14, duration_minutes: 90, last_held_on: null, notes: '' },
      refinement: { cadence_days: 7, duration_minutes: 45, last_held_on: null, notes: '' },
      review: { cadence_days: 14, duration_minutes: 60, last_held_on: null, notes: '' },
      retro: { cadence_days: 14, duration_minutes: 30, last_held_on: null, notes: '' },
    } },
    roles: [{ id: 'r1', user_id: '55555555-5555-4555-8555-555555555555', display_name: 'Rel Mgr',
      employee_id: 'E9', role: 'release_manager', is_primary: true, version: 1 }],
    handover: { mode: 'agile_release', open_releases: 1, handed_over_releases: 0, latest_status: 'planned' } },
  items: [], wip_violations: [], burndown: [], cfd: [], active_sprint_id: null, sites: [],
  sprints: [{ id: 's1', name: 'Sprint 1', goal: 'Goal', status: 'active', starts_on: '2027-01-04',
    ends_on: '2027-01-17', capacity_points: 20, committed_points: 0, completed_points: 0,
    velocity_points: null, retro: {}, version: 1 }],
  releases: [{ id: 'rel1', name: 'Release 1', version_label: '1.0', status: 'ready',
    target_date: null, handover_mode: 'agile_release', handover_record_ref: null, site_id: null,
    om_workflow_ref: null, governance_decision_ref: null, scope_change_percent: 0, version: 1 }],
  metrics: { total_items: 0, done_items: 0, blocked_items: 0, total_points: 0,
    done_points: 0, remaining_points: 0, avg_cycle_hours: null,
    avg_lead_hours: null, velocity_history: [] },
};
const render = (tab: string) => renderApp(
  <Routes><Route path="/projects/:id/agile" element={<ProjectAgilePage />} /></Routes>,
  { route: `/projects/${PID}/agile?tab=${tab}` });
async function reason(u: ReturnType<typeof userEvent.setup>) {
  await u.type(await screen.findByTestId('agile-action-dialog-reason'), 'because it is needed');
  await u.click(screen.getByTestId('agile-action-dialog-submit'));
}

describe('DOM-36 linkage completion', () => {
  it('sprint creation proposes 4 ceremonies and creates their meetings linked to the sprint', async () => {
    await signIn('pm');
    const meetings: unknown[] = []; const links: unknown[] = [];
    server.use(
      http.get(`${API_BASE}/projects/${PID}/agile/board`, () => HttpResponse.json(board)),
      http.post(`${API_BASE}/projects/${PID}/agile/sprints`, () =>
        HttpResponse.json({ id: 's9', version: 1 }, { status: 201 })),
      http.post(`${API_BASE}/meetings`, async ({ request }) => {
        meetings.push(await request.json());
        return HttpResponse.json({ id: `m${meetings.length}` }, { status: 201 }); }),
      http.post(`${API_BASE}/projects/${PID}/methodology/ceremonies`, async ({ request }) => {
        links.push(await request.json());
        return HttpResponse.json({ id: `c${links.length}` }, { status: 201 }); }),
    );
    const u = userEvent.setup(); render('sprints');
    await u.type(await screen.findByTestId('agile-sprint-name'), 'Sprint 9');
    await u.click(screen.getByTestId('agile-sprint-create')); await reason(u);
    expect(await screen.findByTestId('agile-ceremony-proposal')).toBeInTheDocument();
    expect(screen.getByTestId('agile-ceremony-proposal-sprint_planning')).toHaveTextContent('90');
    expect(screen.getByTestId('agile-ceremony-proposal-backlog_refinement')).toBeInTheDocument();
    expect(screen.getByTestId('agile-ceremony-proposal-sprint_review')).toBeInTheDocument();
    expect(screen.getByTestId('agile-ceremony-proposal-sprint_retro')).toBeInTheDocument();
    await u.click(screen.getByTestId('agile-ceremony-proposal-create')); await reason(u);
    await waitFor(() => expect(links).toHaveLength(4));
    expect(meetings).toHaveLength(4);
    expect(links[0]).toMatchObject({ ceremony_kind: 'sprint_planning', sprint_id: 's9' });
  });

  it('releasing a release opens its PAC batch and custody automatically', async () => {
    await signIn('pm');
    const calls: string[] = [];
    server.use(
      http.get(`${API_BASE}/projects/${PID}/agile/board`, () => HttpResponse.json(board)),
      http.put(`${API_BASE}/projects/${PID}/agile/releases/rel1`, () => {
        calls.push('release'); return HttpResponse.json({ ...board.releases[0], status: 'released' }); }),
      http.post(`${API_BASE}/projects/${PID}/methodology/handover-batches`, async ({ request }) => {
        const body = await request.json() as Record<string, unknown>;
        calls.push(`batch:${String(body.batch_code)}:${String(body.release_id)}`);
        return HttpResponse.json({ id: 'b1' }, { status: 201 }); }),
      http.post(`${API_BASE}/projects/${PID}/methodology/handover-batches/b1/custody`, async ({ request }) => {
        const body = await request.json() as Record<string, unknown>;
        calls.push(`custody:${String(body.asset_ref)}`);
        return HttpResponse.json({ id: 'cu1' }, { status: 201 }); }),
    );
    const u = userEvent.setup(); render('releases');
    await u.click(await screen.findByTestId('agile-release-move-released-rel1')); await reason(u);
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[1]).toBe('batch:REL-1.0:rel1');
    expect(calls[2]).toContain('custody:Release 1');
  });

  it('switch dialog shows the refusal reason and settings link after start', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/projects/${PID}/agile/board`, () => HttpResponse.json(board)));
    render('switch');
    expect(await screen.findByTestId('agile-switch-refusal')).toHaveTextContent('refused');
    expect(screen.getByTestId('agile-switch-settings-link')).toHaveAttribute(
      'href', '/admin/settings/pmo/methodology-agile');
  });
});
