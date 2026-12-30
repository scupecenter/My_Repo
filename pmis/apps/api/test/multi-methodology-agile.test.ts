import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * Multi-methodology (97033 + 99999994): waterfall default unchanged,
 * scrum sprint cycle with velocity/rollover/retro, kanban WIP block,
 * hybrid Fix/Flex tolerance, release handover link, inheritance,
 * local suggestions opt-in, FORCE RLS and If-Match/reason enforcement.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let projectId: string;
let adminId: string;
const reason = 'Multi-methodology acceptance test';

async function settings() {
  const r = await admin.api.call('get', '/settings/methodology');
  expect(r.status).toBe(200);
  return r.body as { version: number; [k: string]: unknown };
}
async function saveSettings(patch: Record<string, unknown>) {
  const cur = await settings();
  const { version, ...body } = cur;
  const r = await admin.api.call('put', '/settings/methodology',
    { ...body, ...patch, reason }, { 'If-Match': `"${version}"` });
  expect(r.status).toBe(200);
  return r.body;
}
async function effective() {
  const r = await admin.api.call('get', `/projects/${projectId}/methodology/effective`);
  expect(r.status).toBe(200);
  return r.body;
}
async function setMethodology(m: string) {
  const eff = await effective();
  const r = await admin.api.call('put', `/projects/${projectId}/methodology`,
    { delivery_methodology: m, reason }, { 'If-Match': `"${eff.version}"` });
  expect(r.status).toBe(200);
  return r.body;
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  const suffix = Math.random().toString(36).slice(2, 8);
  projectId = (await db.query(
    "INSERT INTO projects (code, name_en) VALUES ($1, 'Methodology test project') RETURNING id",
    [`METH${suffix}`.toUpperCase()])).rows[0].id;
  adminId = (await db.query(
    "SELECT id FROM users WHERE status = 'active' AND deleted_at IS NULL ORDER BY created_at LIMIT 1")).rows[0].id;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('multi-methodology agile (97033)', () => {
  it('waterfall is the default and MS tabs stay visible', async () => {
    const eff = await effective();
    expect(eff.delivery_methodology).toBe('waterfall');
    expect(eff.visible_tabs).toContain('stages');
    expect(eff.visible_tabs).not.toContain('sprints');
  });

  it('settings save needs If-Match and reason; inheritance resolves org default', async () => {
    const cur = await settings();
    const { version, ...body } = cur;
    expect((await admin.api.call('put', '/settings/methodology',
      { ...body, reason })).status).toBe(428);
    expect((await admin.api.call('put', '/settings/methodology',
      { ...body }, { 'If-Match': `"${version}"` })).status).toBe(422);
    await saveSettings({ default_methodology: 'scrum' });
    const eff = await effective();
    expect(eff.inherited_default_methodology).toBe('scrum');
    await saveSettings({ default_methodology: 'waterfall' });
  });

  it('scrum sprint cycle: velocity snapshot, rollover and retro draft on close', async () => {
    await saveSettings({ allow_switch_after_start: true });
    await setMethodology('scrum');
    for (const role of ['product_owner', 'scrum_master']) {
      const assigned = await admin.api.call('post',
        `/projects/${projectId}/methodology/roles`,
        { user_id: adminId, role, is_primary: true, reason });
      expect(assigned.status).toBe(201);
    }
    const sprint = await admin.api.call('post', `/projects/${projectId}/agile/sprints`,
      { name: 'Sprint 1', status: 'active', goal: 'Ship the first increment', capacity_points: 20, reason });
    expect(sprint.status).toBe(201);
    const done = await admin.api.call('post', `/projects/${projectId}/agile/work-items`,
      { title: 'Done story', kind: 'story', status: 'done', board_column: 'done',
        story_points: 5, sprint_id: sprint.body.id,
        acceptance_criteria: 'Given/when/then passes',
        dod_checked: ['acceptance_criteria_met', 'reviewed'], reason });
    expect(done.status).toBe(201);
    const open = await admin.api.call('post', `/projects/${projectId}/agile/work-items`,
      { title: 'Open story', kind: 'story', status: 'in_progress', board_column: 'in_progress',
        story_points: 3, sprint_id: sprint.body.id, reason });
    expect(open.status).toBe(201);
    const closed = await admin.api.call('put',
      `/projects/${projectId}/agile/sprints/${sprint.body.id}`,
      { status: 'closed', reason }, { 'If-Match': `"${sprint.body.version}"` });
    expect(closed.status).toBe(200);
    expect(Number(closed.body.velocity_points)).toBe(5);
    expect(Number(closed.body.committed_points)).toBe(8);
    expect(closed.body.retro.draft_from.rolled_over_items).toBe(1);
    const board = await admin.api.call('get', `/projects/${projectId}/agile/board`);
    expect(board.body.metrics.velocity_history.length).toBeGreaterThan(0);
    const rolled = board.body.items.find((i: { id: string }) => i.id === open.body.id);
    expect(rolled.sprint_id).toBeNull();
    expect(rolled.status).toBe('ready');
    expect(rolled.carryover_count).toBe(1);
    expect(rolled.origin_sprint_id).toBe(sprint.body.id);
    expect(closed.body.carryover_count).toBe(1);
  });

  it('kanban hard WIP block needs an override reason', async () => {
    const cur = await settings();
    await saveSettings({ kanban: { ...(cur.kanban as object), wip_mode: 'block',
      wip_limits: { backlog: 0, ready: 10, in_progress: 1, review: 3 } } });
    await setMethodology('kanban');
    const first = await admin.api.call('post', `/projects/${projectId}/agile/work-items`,
      { title: 'WIP one', status: 'in_progress', board_column: 'in_progress', reason });
    expect(first.status).toBe(201);
    const blocked = await admin.api.call('post', `/projects/${projectId}/agile/work-items`,
      { title: 'WIP two', status: 'in_progress', board_column: 'in_progress', reason });
    expect(blocked.status).toBe(422);
    const override = await admin.api.call('post', `/projects/${projectId}/agile/work-items`,
      { title: 'WIP two override', status: 'in_progress', board_column: 'in_progress',
        wip_override_reason: 'Expedite approved by sponsor', reason });
    expect(override.status).toBe(201);
    const cur2 = await settings();
    await saveSettings({ kanban: { ...(cur2.kanban as object), wip_mode: 'warn',
      wip_limits: { backlog: 0, ready: 10, in_progress: 5, review: 3 } } });
  });

  it('hybrid Fix/Flex tolerance and release handover link are enforced', async () => {
    await setMethodology('hybrid');
    const release = await admin.api.call('post', `/projects/${projectId}/agile/releases`,
      { name: 'Release 1', status: 'planned', scope_change_percent: 25, reason });
    expect(release.status).toBe(201);
    const ready = await admin.api.call('put',
      `/projects/${projectId}/agile/releases/${release.body.id}`,
      { status: 'ready', reason }, { 'If-Match': `"${release.body.version}"` });
    expect(ready.status).toBe(422);
    const approved = await admin.api.call('put',
      `/projects/${projectId}/agile/releases/${release.body.id}`,
      { status: 'ready', governance_decision_ref: 'CCB-2026-001', reason },
      { 'If-Match': `"${release.body.version}"` });
    expect(approved.status).toBe(200);
    const handed = await admin.api.call('put',
      `/projects/${projectId}/agile/releases/${release.body.id}`,
      { status: 'handed_over', reason }, { 'If-Match': `"${approved.body.version}"` });
    expect(handed.status).toBe(422);
    const linked = await admin.api.call('put',
      `/projects/${projectId}/agile/releases/${release.body.id}`,
      { status: 'handed_over', handover_record_ref: 'HOTO-001', om_workflow_ref: 'OM-001', reason },
      { 'If-Match': `"${approved.body.version}"` });
    expect(linked.status).toBe(200);
    expect(linked.body.handed_over_at).toBeTruthy();
  });

  it('roles, absence coverage, rollup and opt-in local suggestions', async () => {
    const role = await admin.api.call('post', `/projects/${projectId}/methodology/roles`,
      { user_id: adminId, role: 'product_owner', is_primary: true, reason });
    expect(role.status).toBe(201);
    const coverage = await admin.api.call('get',
      `/projects/${projectId}/methodology/absence-coverage`);
    expect(coverage.status).toBe(200);
    const rollup = await admin.api.call('get', '/methodology/portfolio-rollup');
    expect(rollup.status).toBe(200);
    expect(rollup.body.by_methodology.length).toBeGreaterThan(0);
    const off = await admin.api.call('post',
      `/projects/${projectId}/methodology/ai-suggestions`, { scope: 'project' });
    expect(off.body.enabled).toBe(false);
    expect(off.body.can_execute).toBe(false);
    const cur = await settings();
    await saveSettings({ ai: { ...(cur.ai as object), suggestions_enabled: true } });
    const on = await admin.api.call('post',
      `/projects/${projectId}/methodology/ai-suggestions`, { scope: 'project' });
    expect(on.body.enabled).toBe(true);
    expect(on.body.can_execute).toBe(false);
    expect(on.body.human_in_the_loop).toBe(true);
    const cur2 = await settings();
    await saveSettings({ ai: { ...(cur2.ai as object), suggestions_enabled: false } });
    // HITL decision persists with actor + reason; never executes.
    const decision = await admin.api.call('post',
      `/projects/${projectId}/methodology/ai-decisions`,
      { suggestion_key: 'wip:ready', kind: 'wip', decision: 'accepted',
        suggestion: { kind: 'wip' }, reason });
    expect(decision.status).toBe(201);
    expect(decision.body.decision).toBe('accepted');
    expect(decision.body.can_execute).toBe(false);
    expect(decision.body.human_in_the_loop).toBe(true);
    const stored = await db.query(
      'SELECT decision, decided_by FROM steering_methodology_ai_decisions WHERE project_id = $1',
      [projectId]);
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0].decision).toBe('accepted');
    expect(stored.rows[0].decided_by).toBeTruthy();
  });

  it('202612302100: Sprint Goal, DoR/DoD, classes, flow metrics and hybrid rollup', async () => {
    await setMethodology('scrum');
    const noGoal = await admin.api.call('post', `/projects/${projectId}/agile/sprints`,
      { name: 'Goal-less', status: 'active', reason });
    expect(noGoal.status).toBe(422);
    const dorBlocked = await admin.api.call('post', `/projects/${projectId}/agile/work-items`,
      { title: 'Not ready', status: 'ready', story_points: 2, reason });
    expect(dorBlocked.status).toBe(422);
    const ready = await admin.api.call('post', `/projects/${projectId}/agile/work-items`,
      { title: 'Ready story', status: 'ready', story_points: 2,
        acceptance_criteria: 'AC defined',
        dor_checked: ['acceptance_criteria_defined', 'estimate_agreed'], reason });
    expect(ready.status).toBe(201);
    const dodBlocked = await admin.api.call('put',
      `/projects/${projectId}/agile/work-items/${ready.body.id}`,
      { status: 'done', reason }, { 'If-Match': `"${ready.body.version}"` });
    expect(dodBlocked.status).toBe(422);
    const fixedDate = await admin.api.call('post', `/projects/${projectId}/agile/work-items`,
      { title: 'Fixed date', service_class: 'fixed_date', due_at: null, reason });
    expect(fixedDate.status).toBe(422);
    const flow = await admin.api.call('get', `/projects/${projectId}/agile/flow-metrics`);
    expect(flow.status).toBe(200);
    expect(flow.body.throughput.window_days).toBeGreaterThan(0);
    expect(Array.isArray(flow.body.cfd)).toBe(true);
    expect(Array.isArray(flow.body.aging_wip)).toBe(true);
    expect(Array.isArray(flow.body.service_classes)).toBe(true);
    expect(flow.body.velocity.avg_velocity_points).not.toBeNull();
    const hybrid = await admin.api.call('get',
      `/projects/${projectId}/methodology/hybrid-rollup`);
    expect(hybrid.status).toBe(200);
    expect(hybrid.body.agile_track.items).toBeGreaterThan(0);
    expect(hybrid.body.stage_gate_track).toBeTruthy();
    expect(Array.isArray(hybrid.body.links_by_wbs_node)).toBe(true);
    expect(Array.isArray(hybrid.body.links_by_task_instance)).toBe(true);
    const board = await admin.api.call('get', `/projects/${projectId}/agile/board`);
    expect(board.body.flow_metrics).toBeTruthy();
    expect(board.body.hybrid_rollup).toBeTruthy();
    expect(board.body.burnup).not.toEqual(board.body.burndown);
  });

  it('FORCE RLS on every agile table; events immutable', async () => {
    const rls = await db.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
        WHERE relname IN ('agile_sprints','agile_releases','agile_work_items',
          'agile_work_item_events','project_methodology_roles',
          'steering_methodology_ai_decisions') ORDER BY relname`);
    expect(rls.rows).toHaveLength(6);
    for (const row of rls.rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }
    const events = await db.query(
      'SELECT count(*)::int AS n FROM agile_work_item_events WHERE project_id = $1', [projectId]);
    expect(events.rows[0].n).toBeGreaterThan(0);
  });
});
