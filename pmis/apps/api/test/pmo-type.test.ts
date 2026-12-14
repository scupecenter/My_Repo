/**
 * Migration 9629 / PMO-13 (decision PMO-D01): the PMO type setting. The suite runs in the shared
 * test database; `pmo.type` / `pmo.governance_limits` are also written by the pmo-stage-gates and
 * pmo-demand suites, so all three serialize on one advisory lock and each restores the seeded
 * `controlling` / OFF state when it finishes.
 *
 * What it proves:
 *   - the migration and its mirror are identical, and the three doors are SECURITY DEFINER, owned by
 *     sham_definer, with a fixed search_path, PUBLIC revoked and EXECUTE for pmis_app;
 *   - the type starts in `controlling`, and switching through all four types returns the governance of
 *     the new type and the previous type, with the TypeScript table and the database agreeing on every type;
 *   - a missing row reads as the default (`controlling`, source `default`);
 *   - an unknown type, a missing reason and a short reason are refused;
 *   - every switch writes one audit row `pmo_type_update` with the type before and after and the reason;
 *   - a caller without admin.settings gets 403 on both routes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';
import { PMO_GOVERNANCE, type PmoType } from '../src/settings/pmo-type';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '9629_pmo_type_settings', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '9629_pmo_type_settings.sql'), 'utf8');
const TYPES: PmoType[] = ['supportive', 'controlling', 'directive', 'strategic'];

describe('PMO type setting (PMO-13)', () => {
  let app: NestExpressApplication;
  let db: PgClient;
  let admin: Actor;
  let plain: Actor;

  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    await db.query('SELECT pg_advisory_lock(386501)');
    admin = await plainAdmin(app, db);
    plain = await actor(app, db, { grants: [['sites', 'view']] });
  }, 600000);

  afterAll(async () => {
    try {
      await admin.api.call('put', '/settings/pmo-type', { reason: 'PMO-13 test: leave the type on controlling', type: 'controlling' });
    } finally {
      await db.query('SELECT pg_advisory_unlock(386501)');
      await db.end();
      await app.close();
    }
  });

  it('the migration and its mirror are identical, and the doors are definer-owned with PUBLIC revoked', async () => {
    expect(mig).toBe(mirror);
    for (const fn of ['pmo_governance(text)', 'pmo_types_all()', 'pmo_type_get()', 'pmo_type_set(text,text)']) {
      const rows = (await db.query(
        `SELECT p.prosecdef, pg_get_userbyid(p.proowner) AS owner, coalesce(p.proconfig, ARRAY[]::text[]) AS cfg,
                has_function_privilege('public', p.oid, 'EXECUTE') AS pub
           FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.oid = $1::regprocedure`,
        [fn],
      )).rows;
      expect(rows).toHaveLength(1);
      const r = rows[0];
      expect(r.prosecdef).toBe(true);
      expect(r.owner).toBe('sham_definer');
      expect(r.cfg).toContain('search_path=pg_catalog, public');
      expect(r.pub).toBe(false);
      const appRole = (await db.query(`SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'`)).rowCount;
      if (appRole) {
        const ok = (await db.query(`SELECT has_function_privilege('pmis_app', $1::regprocedure, 'EXECUTE') AS r`, [fn])).rows[0].r;
        expect(ok).toBe(true);
      }
    }
  });

  it('starts in controlling, and the TypeScript table agrees with the database on every type', async () => {
    const r = await admin.api.call('get', '/settings/pmo-type');
    expect(r.status).toBe(200);
    expect(r.body.type).toBe('controlling');
    expect(r.body.governance).toEqual(PMO_GOVERNANCE.controlling);
    expect(r.body.source).toBe('global');
    expect(r.body.can_edit).toBe(true);
    expect(r.body.types).toEqual(TYPES.map((t) => PMO_GOVERNANCE[t]));
    for (const t of TYPES) {
      const g = (await db.query(`SELECT pmo_governance($1) AS j`, [t])).rows[0].j;
      expect(g).toEqual(PMO_GOVERNANCE[t]);
      expect(g.gates_features).toBe(false);
      expect(g.gates_settings).toBe(false);
    }
  });

  it('switches through all four types, reports the previous type, and audits every switch', async () => {
    const order: PmoType[] = ['supportive', 'directive', 'strategic', 'controlling'];
    let prev: PmoType = 'controlling';
    for (const t of order) {
      const reason = `PMO-13 test: switch to ${t}`;
      const r = await admin.api.call('put', '/settings/pmo-type', { reason, type: t });
      expect(r.status).toBe(200);
      expect(r.body.type).toBe(t);
      expect(r.body.previous_type).toBe(prev);
      expect(r.body.governance).toEqual(PMO_GOVERNANCE[t]);
      const back = await admin.api.call('get', '/settings/pmo-type');
      expect([back.body.type, back.body.source]).toEqual([t, 'global']);
      const audit = (await db.query(
        `SELECT reason, before, after FROM audit_log WHERE action = 'pmo_type_update' AND entity_type = 'setting' AND entity_id = 'pmo.type' ORDER BY id DESC LIMIT 1`,
      )).rows[0];
      expect(audit.reason).toBe(reason);
      expect(audit.before).toEqual({ type: prev });
      expect(audit.after).toEqual({ type: t });
      prev = t;
    }
  });

  it('a missing row reads as the default', async () => {
    await db.query(`DELETE FROM settings WHERE key = 'pmo.type'`);
    const r = await admin.api.call('get', '/settings/pmo-type');
    expect(r.status).toBe(200);
    expect([r.body.type, r.body.source]).toEqual(['controlling', 'default']);
    expect(r.body.governance).toEqual(PMO_GOVERNANCE.controlling);
    const back = await admin.api.call('put', '/settings/pmo-type', { reason: 'PMO-13 test: restore the row', type: 'controlling' });
    expect(back.status).toBe(200);
    expect(back.body.previous_type).toBe('controlling');
  });

  it('refuses an unknown type, a missing reason and a short reason', async () => {
    expect((await admin.api.call('put', '/settings/pmo-type', { reason: 'PMO-13 test: bad type', type: 'matrix' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/pmo-type', { type: 'supportive' })).status).toBe(422);
    expect((await admin.api.call('put', '/settings/pmo-type', { reason: 'x', type: 'supportive' })).status).toBe(422);
  });

  it('governance limits (P5): OFF by default, bands/tolerances/risk enforce only when activated', async () => {
    const r = await admin.api.call('get', '/settings/pmo-type');
    expect(r.body.governance_limits).toMatchObject({
      enabled: false,
      financial_delegation: { enabled: false, currency: 'LYD' },
      tolerances: { enabled: false, cost_pct: 10, schedule_days: 30 },
      risk: { enabled: false, appetite: 'low' },
    });
    // OFF: checks answer enforced=false.
    expect((await db.query(`SELECT pmo_delegation_check('project_manager', 999999, 'LYD') AS j`)).rows[0].j)
      .toMatchObject({ enforced: false, allowed: true });
    const limits = {
      version: r.body.governance_limits.version, enabled: true,
      financial_delegation: { enabled: true, currency: 'LYD',
        bands: { project_manager: 1000, programme_manager: 5000, pmo: 20000, portfolio_board: 100000 },
        require_second_approver_above: 4000 },
      tolerances: { enabled: true, cost_pct: 10, schedule_days: 30, scope_pct: 5, benefit_pct: 10, escalate_to: 'pmo' },
      risk: { enabled: true, appetite: 'moderate', max_single_exposure: 50000, reserve_pct: 10, reserve_release_requires: 'portfolio_board' },
    };
    const saved = await admin.api.call('put', '/settings/pmo-type',
      { reason: 'P5 test: activate governance limits', type: 'controlling', governance_limits: limits });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.governance_limits.enabled).toBe(true);
    const check = async (sql: string) => (await db.query(sql)).rows[0].j;
    expect(await check(`SELECT pmo_delegation_check('project_manager', 500, 'LYD') AS j`))
      .toMatchObject({ enforced: true, allowed: true, reason_code: 'within_band' });
    expect(await check(`SELECT pmo_delegation_check('project_manager', 3000, 'LYD') AS j`))
      .toMatchObject({ enforced: true, allowed: false, required_role: 'programme_manager' });
    expect(await check(`SELECT pmo_delegation_check('pmo', 5000, 'USD') AS j`))
      .toMatchObject({ allowed: false, reason_code: 'currency_mismatch' });
    expect(await check(`SELECT pmo_tolerance_check('cost_pct', 12) AS j`))
      .toMatchObject({ enforced: true, within: false, escalate_to: 'pmo', reason_code: 'exception' });
    expect(await check(`SELECT pmo_tolerance_check('schedule_days', 10) AS j`)).toMatchObject({ within: true });
    expect(await check(`SELECT pmo_risk_check(60000, 10) AS j`)).toMatchObject({ allowed: false, reason_code: 'above_appetite' });
    expect(await check(`SELECT pmo_risk_check(10000, 5) AS j`)).toMatchObject({ allowed: false });
    expect(await check(`SELECT pmo_risk_check(10000, 10) AS j`)).toMatchObject({ allowed: true });
    // Restore OFF so other suites see the default.
    const off = await admin.api.call('put', '/settings/pmo-type', {
      reason: 'P5 test: restore governance limits OFF', type: 'controlling',
      governance_limits: { ...limits, version: saved.body.governance_limits.version, enabled: false },
    });
    expect(off.status).toBe(200);
    expect((await db.query(`SELECT pmo_delegation_check('project_manager', 999999, 'LYD') AS j`)).rows[0].j.enforced).toBe(false);
  });

  it('behavioral type (P0-7): can_approve routing, mandatory compliance, delegation matrix, atomic save', async () => {
    const check = async (sql: string) => (await db.query(sql)).rows[0].j;
    // Routing for the four types, through the one door.
    const route: Record<string, [string, string]> = {
      supportive: ['programme_manager', 'project_manager'],
      controlling: ['pmo', 'programme_manager'],
      directive: ['pmo', 'programme_manager'],
      strategic: ['portfolio_board', 'pmo'],
    };
    for (const t of TYPES) {
      const put = await admin.api.call('put', '/settings/pmo-type', { reason: `P0-7 test: route ${t}`, type: t });
      expect(put.status, JSON.stringify(put.body)).toBe(200);
      const [yes, no] = route[t]!;
      expect(await check(`SELECT pmo_can_approve('${yes}') AS j`)).toMatchObject({ type: t, can_approve: true });
      expect(await check(`SELECT pmo_can_approve('${no}') AS j`))
        .toMatchObject({ type: t, can_approve: t === 'supportive', ...(t === 'supportive' ? {} : { reason_code: 'routing' }) });
      // Mandatory compliance blocks except in supportive (advisory).
      const comp = await check(`SELECT pmo_compliance_check('[{"code":"risk_review","passed":false}]'::jsonb) AS j`);
      expect(comp.mandatory).toBe(t !== 'supportive');
      expect(comp.ok).toBe(t === 'supportive');
    }
    await expect(db.query(`SELECT pmo_compliance_require('[{"code":"risk_review","passed":false}]'::jsonb) AS j`))
      .rejects.toThrow();
    // The matrix is bilingual and names the types each role approves for.
    const matrix = await check(`SELECT pmo_delegation_matrix() AS j`);
    expect(matrix.rows).toHaveLength(4);
    expect(matrix.rows[2]).toMatchObject({ role: 'pmo', approves_for_types: ['controlling', 'directive'] });
    expect(matrix.rows.every((r: { name_ar: string }) => r.name_ar.length > 0)).toBe(true);
    // Atomic save: a refused limits document leaves the type untouched.
    const before = await admin.api.call('get', '/settings/pmo-type');
    expect(before.body.behavior.approver_role).toBe('portfolio_board');
    const bad = await admin.api.call('put', '/settings/pmo-type', {
      reason: 'P0-7 test: atomic refusal', type: 'supportive',
      governance_limits: { ...before.body.governance_limits, compliance: { enabled: true, required_checks: ['Bad Code'] } },
    });
    expect(bad.status).toBe(422);
    const after = await admin.api.call('get', '/settings/pmo-type');
    expect(after.body.type).toBe(before.body.type);
    expect(after.body.governance_limits.version).toBe(before.body.governance_limits.version);
    // Compliance settings round-trip, OFF by default, then restored OFF.
    const on = await admin.api.call('put', '/settings/pmo-type', {
      reason: 'P0-7 test: compliance checklist on', type: 'controlling',
      governance_limits: { ...after.body.governance_limits, compliance: { enabled: true, required_checks: ['gate_evidence'] } },
    });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(await check(`SELECT pmo_compliance_check('[]'::jsonb) AS j`))
      .toMatchObject({ mandatory: true, ok: false, failed: ['gate_evidence'] });
    const off = await admin.api.call('put', '/settings/pmo-type', {
      reason: 'P0-7 test: compliance checklist off', type: 'controlling',
      governance_limits: { ...on.body.governance_limits, compliance: { enabled: false, required_checks: [] } },
    });
    expect(off.status).toBe(200);
  });

  it('refuses a caller without admin.settings on both routes', async () => {
    expect((await plain.api.call('get', '/settings/pmo-type')).status).toBe(403);
    expect((await plain.api.call('put', '/settings/pmo-type', { reason: 'PMO-13 test: no rights', type: 'supportive' })).status).toBe(403);
  });
});
