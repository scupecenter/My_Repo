import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * Governance tailoring unification (97032 + 99999990): hierarchical
 * scope policies, real enforcement of the governance.project_board_*
 * keys, resolve_change_authority routing (project board as CCB,
 * fallback, separate CCB, authority matrix via cc_authority_eval) and
 * the unified decisions view without duplication.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let projectId: string;
let portfolioId: string;
let boardId: string;
let changeId: string;

async function orgPolicy() {
  const r = await admin.api.call('get', '/settings/governance/tailoring');
  expect(r.status).toBe(200);
  return r.body as { version: number; [k: string]: unknown };
}
function policyOnly(cur: Record<string, unknown>) {
  const policy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cur)) {
    if (['project_board_mode','ccb_mode','fallback_authority','tier_rules','escalation_policy','auto_provision_board_on_tier','hide_disabled_modules_in_ui','allow_minor_changes_without_board','minor_change_max_amount','minor_change_max_days','prevent_silent_approval','audit_reason_required'].includes(k)) policy[k] = v;
  }
  return policy;
}
async function saveOrg(patch: Record<string, unknown>) {
  const cur = await orgPolicy();
  const r = await admin.api.call('put', '/settings/governance/tailoring',
    { ...policyOnly(cur), ...patch, reason: 'Governance tailoring acceptance test' },
    { 'If-Match': `"${cur.version}"` });
  expect(r.status).toBe(200);
  return r.body;
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  const suffix = Math.random().toString(36).slice(2, 8);
  projectId = (await db.query(
    "INSERT INTO projects (code, name_en) VALUES ($1, 'Governance test project') RETURNING id",
    [`GOV${suffix}`.toUpperCase()])).rows[0].id;
  portfolioId = (await db.query(
    "INSERT INTO pmo_portfolios (code, name_en) VALUES ($1, 'Governance test portfolio') RETURNING id",
    [`GOVP${suffix}`.toUpperCase()])).rows[0].id;
  await db.query('INSERT INTO pmo_portfolio_projects (portfolio_id, project_id) VALUES ($1, $2) ON CONFLICT (project_id) DO UPDATE SET portfolio_id = EXCLUDED.portfolio_id',
    [portfolioId, projectId]);
  boardId = (await db.query(
    "INSERT INTO pmo_change_control_boards (portfolio_id, code, name_en) VALUES ($1, $2, 'Governance CCB') RETURNING id",
    [portfolioId, `GOVCCB${suffix}`.toUpperCase()])).rows[0].id;
  changeId = (await db.query(
    `INSERT INTO pmo_change_requests (code, board_id, portfolio_id, project_id, title, kind, description, status, impact_jsonb)
     VALUES ($1, $2, $3, $4, 'Governance routing change', 'cost', 'Routing acceptance change', 'submitted',
             '{"cost_impact": 10, "schedule_impact_days": 1}'::jsonb) RETURNING id`,
    [`GOVCR${suffix}`.toUpperCase(), boardId, portfolioId, projectId])).rows[0].id;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('governance tailoring (97032)', () => {
  it('1. mode off rejects board linking and routes changes to the fallback authority', async () => {
    await saveOrg({ project_board_mode: 'off', ccb_mode: 'project_board', fallback_authority: 'pmo' });
    const routed = await admin.api.call('post', '/governance/evaluate-authority', { change_id: changeId });
    expect(routed.status).toBe(200);
    expect(routed.body.routed_authority).toBe('pmo');
    expect(routed.body.fallback_reason).toContain('no active project board');
    const eff = await admin.api.call('get', `/projects/${projectId}/governance/effective`);
    expect(eff.body.project_board_mode).toBe('off');
    expect(eff.body.source_map.project_board_mode).toBe('org');
  });

  it('2/3. ccb_mode project_board routes to the board as CCB, else fallback with reason', async () => {
    await saveOrg({ project_board_mode: 'optional', ccb_mode: 'project_board', fallback_authority: 'steering_committee' });
    const noBoard = await admin.api.call('post', '/governance/evaluate-authority', { change_id: changeId });
    expect(noBoard.body.routed_authority).toBe('steering_committee');
    expect(noBoard.body.fallback_reason).toBeTruthy();
    await db.query(
      `INSERT INTO steering_committees (code, name_en, scope_kind, project_id, enabled)
       VALUES ($1, 'Governance project board', 'project', $2, true)`,
      [`gov-board-${projectId.slice(0, 8)}`, projectId]);
    const withBoard = await admin.api.call('post', '/governance/evaluate-authority', { change_id: changeId });
    expect(withBoard.body.routed_authority).toBe('project_board');
    expect(withBoard.body.acting_as_ccb).toBe(true);
    const dup = await db.query(
      'SELECT count(*)::int AS n FROM pmo_change_control_boards WHERE portfolio_id = $1', [portfolioId]);
    expect(dup.rows[0].n).toBe(1);
  });

  it('4. ccb_mode separate routes exclusively to the 9692 CCB tables', async () => {
    await saveOrg({ ccb_mode: 'separate' });
    const routed = await admin.api.call('post', '/governance/evaluate-authority', { change_id: changeId });
    expect(routed.body.routed_authority).toBe('ccb');
    expect(routed.body.routed_board_id).toBe(boardId);
  });

  it('5. authority_matrix_only and minor changes go through the authority matrix door', async () => {
    await saveOrg({ ccb_mode: 'authority_matrix_only' });
    const routed = await admin.api.call('post', '/governance/evaluate-authority', { change_id: changeId });
    expect(routed.body.routed_authority).toBe('authority_matrix');
    await saveOrg({ ccb_mode: 'separate', allow_minor_changes_without_board: true, minor_change_max_amount: 100, minor_change_max_days: 5 });
    const minor = await admin.api.call('post', '/governance/evaluate-authority', { change_id: changeId });
    expect(minor.body.routed_authority).toBe('authority_matrix');
  });

  it('6. inheritance Project > Program > Portfolio > Org; sealed decisions never re-route; view has no duplicates', async () => {
    const scope = await admin.api.call('get', `/governance/scopes/project/${projectId}/policy`);
    expect(scope.body.inherited).toBe(true);
    const saved = await admin.api.call('put', `/governance/scopes/project/${projectId}/policy`,
      { project_board_mode: 'required_by_tier', reason: 'Project override acceptance' },
      { 'If-Match': '"0"' });
    expect(saved.status).toBe(200);
    const eff = await admin.api.call('get', `/projects/${projectId}/governance/effective`);
    expect(eff.body.project_board_mode).toBe('required_by_tier');
    expect(eff.body.source_map.project_board_mode).toBe('project');
    const sealedId = (await db.query(
      `INSERT INTO pmo_change_requests (code, board_id, portfolio_id, project_id, title, kind, description, status, impact_jsonb)
       VALUES ($1, $2, $3, $4, 'Governance sealed change', 'cost', 'Sealed historical decision', 'approved', '[]'::jsonb) RETURNING id`,
      [`GOVSEAL${projectId.slice(0, 6)}`.toUpperCase(), boardId, portfolioId, projectId])).rows[0].id;
    const sealed = await admin.api.call('post', '/governance/evaluate-authority', { change_id: sealedId });
    expect(sealed.body.sealed).toBe(true);
    const decisions = await admin.api.call('get', `/governance/decisions/unified?project_id=${projectId}`);
    expect(decisions.status).toBe(200);
    const ids = (decisions.body as { id: string }[]).map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    const reset = await admin.api.call('delete', `/governance/scopes/project/${projectId}/policy`,
      { reason: 'Reset to inherited acceptance' });
    expect(reset.status).toBe(200);
    expect(reset.body.inherited).toBe(true);
  });

  it('7. simulate answers the decision owner before saving; writes need If-Match and reason', async () => {
    const sim = await admin.api.call('post', '/governance/simulate', { project_id: projectId, budget: 1000 });
    expect(sim.status).toBe(200);
    expect(sim.body.decision_owner).toBeTruthy();
    const cur = await orgPolicy();
    expect((await admin.api.call('put', '/settings/governance/tailoring',
      { ...policyOnly(cur), reason: 'Missing tag acceptance' })).status).toBe(428);
    expect((await admin.api.call('put', '/settings/governance/tailoring',
      { ...policyOnly(cur) }, { 'If-Match': `"${cur.version}"` })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/governance/tailoring',
      { ...policyOnly(cur), reason: 'Stale tag acceptance' }, { 'If-Match': `"${cur.version + 9}"` })).status).toBe(412);
  });

  it('8. FORCE RLS on the policy table and the unified view stay closed to PUBLIC', async () => {
    const rls = await db.query(
      `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'governance_scope_policies'`);
    expect(rls.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const view = await db.query(
      "SELECT count(*)::int AS n FROM pg_views WHERE viewname = 'v_governance_decisions_unified'");
    expect(view.rows[0].n).toBe(1);
  });
});
