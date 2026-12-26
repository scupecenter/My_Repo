import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';
import {
  DEFAULT_AUTHORITY_MATRIX, mergeAuthorityMatrix, resolveChangeAuthority,
} from '../src/pmo-governance/authority-matrix.rules';

/**
 * 999695 (gap 1 of 6): the approved change_control register record drives
 * baseline draft/cost/EVM/risk with one Outbox event; tolerance/CCB is
 * enforced from the register approval path (inside tolerance L2 stands,
 * outside it a linked steering submission must carry an approved signed
 * decision with its baseline effect delivered); the four CCB holes refuse:
 * enforcement on a project the change does not name, direct status minting
 * and non-member deciding, What-If links without belonging, and AI reads
 * without the record module permission (ai-reader.service.ts fence).
 */
let db: PgClient;
let prevMatrix: unknown;
let prevFeatures: unknown;

const tag = () => randomBytes(3).toString('hex').toUpperCase();

async function setup(costImpact: number) {
  const t = tag();
  const creator = (await makeUser(db)).id;
  const chair = (await makeUser(db)).id;
  const pf = (await db.query(
    `INSERT INTO pmo_portfolios (code, name_en) VALUES ($1, $1) RETURNING id`, [`PF${t}`])).rows[0].id as string;
  const proj = (await db.query(
    `INSERT INTO projects (code, name_en, status) VALUES ($1, $1, 'draft') RETURNING id`, [`PR${t}`])).rows[0].id as string;
  await db.query(`SELECT set_config('app.project_activation', '1', false)`);
  await db.query(`UPDATE projects SET status = 'active', is_active = true WHERE id = $1`, [proj]);
  await db.query(`SELECT set_config('app.project_activation', '', false)`);
  await db.query(`INSERT INTO pmo_portfolio_projects (portfolio_id, project_id) VALUES ($1, $2) ON CONFLICT (project_id) DO UPDATE SET portfolio_id = EXCLUDED.portfolio_id`, [pf, proj]);
  const board = (await db.query(
    `INSERT INTO pmo_change_control_boards (portfolio_id, code, name_en) VALUES ($1, $2, $2) RETURNING id`,
    [pf, `CCB${t}`])).rows[0].id as string;
  await db.query(`INSERT INTO pmo_ccb_members (board_id, user_id, role) VALUES ($1, $2, 'chair')`, [board, chair]);
  const committee = (await db.query(
    `INSERT INTO steering_committees (code, name_en, scope_kind, portfolio_id)
     VALUES ($1, $1, 'portfolio', $2) RETURNING id`, [`sc${t.toLowerCase()}`, pf])).rows[0].id as string;
  await db.query(
    `INSERT INTO steering_committee_members (committee_id, user_id, role) VALUES ($1, $2, 'chair')`,
    [committee, chair]);
  const site = await makeSite(db, 5, { prefix: 'CC' });
  const siteId = site.id;
  await db.query(`UPDATE sites SET project_id = $1 WHERE id = $2`, [proj, siteId]);
  const baseline = (await db.query(
    `INSERT INTO baseline_versions (version, label, status, project_id, approved_by, approved_at)
     VALUES ((SELECT coalesce(max(version), 0) + 1 FROM baseline_versions), $1, 'approved', $2, $3, now())
     RETURNING id`, [`base-${t}`, proj, chair])).rows[0].id as string;
  await db.query(
    `INSERT INTO baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date)
     VALUES ($1, $2, 5, 'M1', DATE '2027-01-10')`, [baseline, siteId]);
  await db.query(
    `INSERT INTO pmo_baseline_costs (version_id, site_id, region_id, currency, planned_cost)
     VALUES ($1, $2, 5, 'LYD', 1000)`, [baseline, siteId]);
  const record = (await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, state, created_by, data)
     VALUES (gen_random_uuid(), 'change_control', true, 'entry', $1, $2::jsonb) RETURNING id`,
    [creator, JSON.stringify({
      change_id: `CHG-${t}`, project_ref: `PR${t}`, plan_item_ref: 'PLAN-1',
      pmo_request_ref: `REQ-${t}`, responsible_user: creator, due_date: '2027-02-01',
      cost_impact: costImpact, currency: 'LYD', schedule_impact_days: 5,
      risk_impact: 'Delivery risk rises if the change slips.', reason: 'Loop test change.',
    })])).rows[0].id as string;
  return { t, creator, chair, pf, proj, board, committee, siteId, baseline, record };
}

async function asAdmin<T>(adminId: string, fn: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try {
    await beginAs(db, adminId);
    await db.query('SET LOCAL ROLE sham_app');
    const out = await fn();
    await db.query('COMMIT');
    return out;
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw e;
  }
}

async function asActor<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try {
    await beginAs(db, userId);
    const out = await fn();
    await db.query('COMMIT');
    return out;
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw e;
  }
}

beforeAll(async () => {
  db = await superDb();
  await db.query('SELECT pg_advisory_lock(9996951)');
  prevMatrix = (await db.query(
    `SELECT value FROM settings WHERE key = 'governance.authority_matrix'`)).rows[0]?.value;
  prevFeatures = (await db.query(
    `SELECT value FROM settings WHERE key = 'pmo.features.settings'`)).rows[0]?.value;
  const matrix = {
    enabled: true,
    rows: [{ kind: 'change', approver_roles: ['pmo_manager'], recommender_roles: ['pmo_secretary'],
      notify_roles: ['sponsor'], max_amount: 1000, currency: 'LYD',
      max_schedule_days: 14, tolerance_pct: 0, always_committee: false }],
  };
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at)
     VALUES ('governance.authority_matrix', $1::jsonb, 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(matrix)]);
});

afterAll(async () => {
  if (prevMatrix !== undefined) {
    await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'governance.authority_matrix'`,
      [JSON.stringify(prevMatrix)]);
  }
  if (prevFeatures !== undefined) {
    await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'pmo.features.settings'`,
      [JSON.stringify(prevFeatures)]);
  }
  await db.query('SELECT pg_advisory_unlock(9996951)').catch(() => undefined);
  await db.end();
});

describe('change_control loop (999695)', () => {
  it('mirror is byte-identical and the AI reader fences by module permission', () => {
    const root = join(__dirname, '..', '..', '..');
    expect(readFileSync(join(root, 'apps/api/prisma/migrations/999695_change_control_loop/migration.sql'), 'utf8'))
      .toBe(readFileSync(join(root, 'db/sql/999695_change_control_loop.sql'), 'utf8'));
    const ai = readFileSync(join(root, 'apps/api/src/ai/ai-reader.service.ts'), 'utf8');
    // every read/list/count path carries the record module permission
    expect(ai.match(/app_has_permission/g)?.length).toBe(16); // 15 record fences + canRead unit gate
    expect(ai).toContain('d.module_key');
    // folded #4447: canRead also needs the kind's unit view right
    for (const u of ['task: "sites"', 'document: "library"', 'company: "contractors"', '"warehouse-item": "warehouse"', 'unit_ok']) {
      expect(ai).toContain(u);
    }
  });

  it('inside tolerance: approval opens a draft baseline, cost/EVM link, risk entry, projection and one Outbox row', async () => {
    const s = await setup(100);
    await asActor(s.chair, () => db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [s.record]));
    const sub = await db.query(
      `SELECT count(*)::int AS n FROM steering_submissions WHERE register_record_id = $1`, [s.record]);
    expect(sub.rows[0].n).toBe(0);
    await asActor(s.chair, () => db.query(
      `UPDATE register_records SET state = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`,
      [s.record, s.chair]));
    const st = (await db.query(`SELECT cc_loop_status($1) AS j`, [s.record])).rows[0].j;
    expect(st.authority.route).toBe('pmo');
    expect(st.pmo_change_request_id).toBeTruthy();
    expect(st.baseline_draft_version_id).toBeTruthy();
    expect(st.risk_record_id).toBeTruthy();
    expect(st.outbox_status).toBe('pending');
    const draft = await db.query(
      `SELECT status, source_baseline_version_id FROM baseline_versions WHERE id = $1`,
      [st.baseline_draft_version_id]);
    expect(draft.rows[0].status).toBe('draft'); // opened, never raised by the loop
    expect(draft.rows[0].source_baseline_version_id).toBe(s.baseline);
    const entry = await db.query(
      `SELECT baseline_date::text AS d FROM baseline_entries WHERE version_id = $1`,
      [st.baseline_draft_version_id]);
    expect(entry.rows[0].d).toBe('2027-01-10'); // site-less record: dates copied unchanged
    const cost = await db.query(
      `SELECT planned_cost::float AS c FROM pmo_baseline_costs WHERE version_id = $1`,
      [st.baseline_draft_version_id]);
    expect(cost.rows[0].c).toBe(1100); // 1000 planned + 100 cost impact (EVM BAC candidate)
    const approved = await db.query(
      `SELECT status FROM baseline_versions WHERE id = $1`, [s.baseline]);
    expect(approved.rows[0].status).toBe('approved'); // previous baseline untouched
  });

  it('outside tolerance: submit escalates to steering and approval is refused until decision + baseline effect', async () => {
    const s = await setup(5000);
    await asActor(s.chair, () => db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [s.record]));
    const sub = (await db.query(
      `SELECT id, stage, board_id, portfolio_id, baseline_version_id
         FROM steering_submissions WHERE register_record_id = $1`, [s.record])).rows[0];
    expect(sub).toBeTruthy();
    expect(sub.board_id).toBe(s.board);
    expect(sub.portfolio_id).toBe(s.pf);
    expect(sub.baseline_version_id).toBe(s.baseline);
    await expect(asActor(s.chair, () => db.query(
      `UPDATE register_records SET state = 'approved', approved_by = $2 WHERE id = $1`,
      [s.record, s.chair]))).rejects.toThrow(/change_control_steering_decision_required/);
    // The signed steering decision lands and its existing baseline effect
    // delivers (simulated here by the frozen baseline the effect writes).
    const frozen = (await db.query(
      `INSERT INTO baseline_versions (version, label, status, project_id, approved_by, approved_at)
       VALUES ((SELECT coalesce(max(version), 0) + 1 FROM baseline_versions), $1, 'approved', $2, $3, now())
       RETURNING id`, [`frozen-${s.t}`, s.proj, s.chair])).rows[0].id as string;
    await db.query(
      `INSERT INTO steering_decisions (submission_id, outcome, rationale, evidence_pack_sha256, decision_sha256, signed_by, signed_at, effect_status)
       VALUES ($1, 'approved', 'Approved by the committee.', repeat('a', 64), repeat('b', 64), $2, now(), 'effect_delivered')`,
      [sub.id, s.chair]);
    await db.query(
      `UPDATE steering_submissions SET stage = 'decided', new_baseline_version_id = $2, effect_status = 'effect_delivered'
        WHERE id = $1`, [sub.id, frozen]);
    await asActor(s.chair, () => db.query(
      `UPDATE register_records SET state = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`,
      [s.record, s.chair]));
    const st = (await db.query(`SELECT cc_loop_status($1) AS j`, [s.record])).rows[0].j;
    expect(st.authority.route).toBe('steering_committee');
    expect(st.steering_decision).toBe('approved');
    expect(st.baseline_version_id).toBe(frozen); // linked, no second draft raised
    expect(st.baseline_draft_version_id).toBeNull();
    expect(st.outbox_status).toBe('pending');
    const cost = await db.query(
      `SELECT planned_cost::float AS c FROM pmo_baseline_costs WHERE version_id = $1`, [frozen]);
    expect(cost.rows[0].c).toBe(6000);
  });

  it('CCB holes: direct status minting, non-member decide, foreign-project enforcement, foreign What-If link all refuse', async () => {
    const s = await setup(100);
    const admin = (await makeAdmin(db)).id;
    const otherProj = (await db.query(
      `INSERT INTO projects (code, name_en, status) VALUES ($1, $1, 'draft') RETURNING id`,
      [`PX${s.t}`])).rows[0].id as string;
    await db.query(`SELECT set_config('app.project_activation', '1', false)`);
    await db.query(`UPDATE projects SET status = 'active', is_active = true WHERE id = $1`, [otherProj]);
    await db.query(`SELECT set_config('app.project_activation', '', false)`);

    // (b) a new change cannot be minted approved through the save door
    await expect(asAdmin(admin, () => db.query(
      `SELECT pmo_change_request_save(NULL, $1, $2, NULL, $3, NULL, NULL, 'Minted', 'cost', 'Minted approved.', '[]'::jsonb, 'approved', 'test reason', NULL)`,
      [s.board, s.pf, s.proj]))).rejects.toThrow(/CCB\/steering decision/);

    const change = (await asAdmin(admin, () => db.query(
      `SELECT pmo_change_request_save(NULL, $1, $2, NULL, $3, 'G1', NULL, 'Real change', 'cost', 'A real change.', '[]'::jsonb, 'submitted', 'test reason', NULL) AS j`,
      [s.board, s.pf, s.proj]))).rows[0].j;

    // (b) an admin who is not a chair/member of the board cannot decide it
    await expect(asAdmin(admin, () => db.query(
      `SELECT pmo_change_decide($1, 'kill', 'test reason')`, [change.id])))
      .rejects.toThrow(/chair\/member/);

    // chair decides kill; enforcement on a foreign project still refuses
    await db.query(`INSERT INTO pmo_ccb_members (board_id, user_id, role) VALUES ($1, $2, 'chair')
                    ON CONFLICT (board_id, user_id) DO UPDATE SET role = 'chair'`, [s.board, admin]);
    await asAdmin(admin, () => db.query(`SELECT pmo_change_decide($1, 'kill', 'test reason')`, [change.id]));
    await db.query(
      `UPDATE settings SET value = jsonb_set(value, '{change_control,enforcement_enabled}', 'true'::jsonb)
        WHERE key = 'pmo.features.settings'`);
    // (a) wrong project
    await expect(asAdmin(admin, () => db.query(
      `SELECT pmo_gate_enforce($1, 'G1', 'kill', $2, 'test reason')`, [otherProj, change.id])))
      .rejects.toThrow(/does not name that project/);
    // (a) wrong gate on the right project
    await expect(asAdmin(admin, () => db.query(
      `SELECT pmo_gate_enforce($1, 'G9', 'kill', $2, 'test reason')`, [s.proj, change.id])))
      .rejects.toThrow(/another gate/);
    const untouched = await db.query(`SELECT status FROM projects WHERE id = $1`, [otherProj]);
    expect(untouched.rows[0].status).toBe('active');

    // folded #4447: save transitions are an allow-list; withdrawn never revives,
    // a draft is not decided, and enforcement follows the latest decision only
    const draft = (await asAdmin(admin, () => db.query(
      `SELECT pmo_change_request_save(NULL, $1, $2, NULL, $3, 'G1', NULL, 'Draft change', 'cost', 'A draft change.', '[]'::jsonb, 'draft', 'test reason', NULL) AS j`,
      [s.board, s.pf, s.proj]))).rows[0].j;
    await expect(asAdmin(admin, () => db.query(
      `SELECT pmo_change_decide($1, 'approve', 'test reason')`, [draft.id])))
      .rejects.toThrow(/Only a submitted change can be decided/);
    await expect(asAdmin(admin, () => db.query(
      `SELECT pmo_change_request_save($1, $2, $3, NULL, $4, 'G1', NULL, 'Draft change', 'cost', 'A draft change.', '[]'::jsonb, 'under_review', 'test reason', NULL)`,
      [draft.id, s.board, s.pf, s.proj]))).rejects.toThrow(/status move is not allowed/);
    await asAdmin(admin, () => db.query(
      `SELECT pmo_change_request_save($1, $2, $3, NULL, $4, 'G1', NULL, 'Draft change', 'cost', 'A draft change.', '[]'::jsonb, 'withdrawn', 'test reason', NULL)`,
      [draft.id, s.board, s.pf, s.proj]));
    await expect(asAdmin(admin, () => db.query(
      `SELECT pmo_change_request_save($1, $2, $3, NULL, $4, 'G1', NULL, 'Draft change', 'cost', 'A draft change.', '[]'::jsonb, 'submitted', 'test reason', NULL)`,
      [draft.id, s.board, s.pf, s.proj]))).rejects.toThrow(/status move is not allowed/);
    const held = (await asAdmin(admin, () => db.query(
      `SELECT pmo_change_request_save(NULL, $1, $2, NULL, $3, 'G1', NULL, 'Held change', 'cost', 'A held change.', '[]'::jsonb, 'submitted', 'test reason', NULL) AS j`,
      [s.board, s.pf, s.proj]))).rows[0].j;
    await asAdmin(admin, () => db.query(`SELECT pmo_change_decide($1, 'hold', 'test reason')`, [held.id]));
    await expect(asAdmin(admin, () => db.query(
      `SELECT pmo_gate_enforce($1, 'G1', 'kill', $2, 'test reason')`, [s.proj, held.id])))
      .rejects.toThrow(/latest CCB decision/);

    // (c) What-If: an approved change of another project/site cannot open a scenario
    const approvedForeign = (await db.query(
      `INSERT INTO pmo_change_requests (code, board_id, portfolio_id, project_id, title, kind, description, status)
       VALUES ($1, $2, $3, $4, 'Foreign', 'cost', 'Foreign approved change.', 'approved') RETURNING id`,
      [`PCC-F${s.t}`, s.board, s.pf, otherProj])).rows[0].id as string;
    const site = await makeSite(db, 5, { prefix: 'CC' });
    await db.query(`UPDATE sites SET project_id = $2 WHERE id = $1`, [site.id, s.proj]);
    const scenario = (await db.query(
      `INSERT INTO what_if_scenarios (site_id, project_id, region_id, name, status)
       VALUES ($1, $2, 5, 'Loop scenario', 'draft') RETURNING id`, [site.id, s.proj])).rows[0].id as string;
    await expect(db.query(
      `SELECT what_if_governance_ok($1, NULL, $2)`, [approvedForeign, scenario]))
      .rejects.toThrow(/does not belong/);
    const approvedOwn = (await db.query(
      `INSERT INTO pmo_change_requests (code, board_id, portfolio_id, project_id, title, kind, description, status)
       VALUES ($1, $2, $3, $4, 'Own', 'cost', 'Own approved change.', 'approved') RETURNING id`,
      [`PCC-O${s.t}`, s.board, s.pf, s.proj])).rows[0].id as string;
    await db.query(`SELECT what_if_governance_ok($1, NULL, $2)`, [approvedOwn, scenario]);

    // folded #4447: a site-only scenario belongs to the site's project
    const siteOnly = (await db.query(
      `INSERT INTO what_if_scenarios (site_id, project_id, region_id, name, status)
       VALUES ($1, NULL, 5, 'Site-only scenario', 'draft') RETURNING id`, [site.id])).rows[0].id as string;
    await db.query(`SELECT what_if_governance_ok($1, NULL, $2)`, [approvedOwn, siteOnly]);
    await expect(db.query(
      `SELECT what_if_governance_ok($1, NULL, $2)`, [approvedForeign, siteOnly]))
      .rejects.toThrow(/does not belong/);

    // folded #4447: an inactive steering decision is not an approval
    const subId = (await db.query(
      `INSERT INTO steering_submissions (committee_id, portfolio_id, project_id, kind, title, presenter_id)
       VALUES ($1, $2, $3, 'change', 'Inactive decision', $4) RETURNING id`,
      [s.committee, s.pf, s.proj, s.chair])).rows[0].id as string;
    const decId = (await db.query(
      `INSERT INTO steering_decisions (submission_id, outcome, status, rationale, evidence_pack_sha256, decision_sha256, signed_by, signed_at)
       VALUES ($1, 'approved', 'superseded', 'Superseded approval.', repeat('c', 64), repeat('d', 64), $2, now()) RETURNING id`,
      [subId, s.chair])).rows[0].id as string;
    await expect(db.query(
      `SELECT what_if_governance_ok(NULL, $1, $2)`, [decId, scenario]))
      .rejects.toThrow(/not an approval/);
  });

  it('folded #4447: L2 cap binds beside the matrix; resolveChangeAuthority mirrors it', async () => {
    const matrix = mergeAuthorityMatrix({
      enabled: true,
      rows: DEFAULT_AUTHORITY_MATRIX.rows.map((r) => r.kind === 'change'
        ? { ...r, max_amount: 1000, currency: 'LYD', max_schedule_days: 14, tolerance_pct: 0 }
        : r),
    });
    expect(resolveChangeAuthority(matrix, { amount: 900, currency: 'LYD', l2_limit: 2000 }))
      .toMatchObject({ change_route: 'l2', within_tolerance: true, can_execute: false });
    const over = resolveChangeAuthority(matrix, { amount: 900, currency: 'LYD', l2_limit: 500 });
    expect(over.change_route).toBe('steering');
    expect(over.reasons).toContain('amount_over_l2_limit');
    // folded #4447 assertions: matrix limit, schedule and currency escalate
    const overMatrix = resolveChangeAuthority(matrix, { amount: 1001, currency: 'LYD', l2_limit: 5000 });
    expect(overMatrix.change_route).toBe('steering');
    expect(overMatrix.reasons).toContain('amount_over_tolerance');
    expect(resolveChangeAuthority(matrix, { schedule_delta_days: 15 }).change_route).toBe('steering');
    expect(resolveChangeAuthority(matrix, { amount: 1, currency: 'USD' }).reasons)
      .toContain('currency_mismatch');

    // In the database: amount 100 is inside the matrix (1000) but over an
    // L2 cap of 50, so submit escalates to steering.
    const prevLimits = (await db.query(
      `SELECT value FROM settings WHERE key = 'approvals.limits'`)).rows[0]?.value;
    try {
      await db.query(
        `INSERT INTO settings (key, value, description, updated_at)
         VALUES ('approvals.limits', $1::jsonb, 'test', now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [JSON.stringify({ version: 1, rows: [
          { register_key: 'change_control', level: 2, max_amount: 50 }] })]);
      const s = await setup(100);
      const ev = (await db.query(`SELECT cc_authority_eval($1) AS j`, [s.record])).rows[0].j;
      expect(ev.route).toBe('steering_committee');
      expect(ev.change_route).toBe('steering');
      expect(ev.reasons).toContain('amount_over_l2_limit');
      expect(ev.l2_limit).toBe(50);
      expect(ev.can_execute).toBe(false);
      await asActor(s.chair, () => db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [s.record]));
      const sub = await db.query(
        `SELECT count(*)::int AS n FROM steering_submissions WHERE register_record_id = $1`,
        [s.record]);
      expect(sub.rows[0].n).toBe(1);
    } finally {
      if (prevLimits !== undefined) {
        await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'approvals.limits'`,
          [JSON.stringify(prevLimits)]);
      }
    }
  });

  it('folded #4447: draft-only loops, dead 1155 links gone, NCR on quality/ncr', async () => {
    const root = join(__dirname, '..', '..', '..');
    const mig = readFileSync(join(root, 'db/sql/999695_change_control_loop.sql'), 'utf8');
    for (const name of [
      'pmo_change_authority_eval', 'pmo_change_steering_open(nid, p_reason)',
      'steering_required', "'change_control.approved'", 'baseline_versions_change_draft',
      "'final_baseline_approval', 'human'", "'can_execute', false",
      'The latest CCB decision for this change is not this enforcement',
      'Board, portfolio and project are fixed once the change is submitted',
      'what_if_governance_ok(sc.change_request_id, sc.steering_decision_id, sc.id)',
      "target_register IN ('ncr_capa', 'stakeholder_directory')",
      // folded #4447 assertions
      "'cost_delta'", "'evm'", "'schedule_delta_days'", "'risk_items'",
      "'baseline_draft_id'", 'pmo_evm_status', "automation_emit_event('change_control'",
      'change_id uuid REFERENCES public.pmo_change_requests',
      'DROP FUNCTION IF EXISTS public.what_if_governance_ok(uuid, uuid)',
      'pmo_change_requests_steering_fk', "wf_err('action_forbidden'",
      'A new change starts draft or submitted',
      'This status move is not allowed here',
      'Only a submitted change can be decided',
      "'site_leases', 'om_tickets', 'material_reconciliation'",
    ]) expect(mig).toContain(name);
    // draft-only: no loop supersedes or auto-approves a baseline
    expect(mig).not.toContain("SET status = 'superseded'");
    expect(mig).not.toMatch(/baseline_versions SET status = 'approved'/);
    expect(mig).not.toMatch(/CREATE TABLE/i);
    const dead = await db.query(
      `SELECT count(*)::int AS n FROM register_links
        WHERE target_register IN ('ncr_capa', 'stakeholder_directory')
           OR register_key IN ('site_leases', 'om_tickets', 'material_reconciliation')`);
    expect(dead.rows[0].n).toBe(0);
    const ncr = await db.query(
      `SELECT register_key, target_register, target_record_type FROM register_links
        WHERE field_code = 'ncr_record_id' AND register_key IN ('hse_indicators', 'lessons_learned')
        ORDER BY register_key`);
    for (const row of ncr.rows) {
      expect(row.target_register).toBe('quality');
      expect(row.target_record_type).toBe('ncr');
    }
  });
});
