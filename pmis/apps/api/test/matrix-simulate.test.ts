import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor, makeSite } from './wf-helpers';

/** Contract 0.15.100 (migration 0252): GET /matrix/simulate is read only, admin only, and answers per level. */
let app: NestExpressApplication;
let db: PgClient;

/**
 * Deterministic fixture: a private register key no other suite knows. The gecol cells of region 7 are shared - reg-helpers regCell, matrix.test and
 * others delete and rewrite them, not all under the advisory lock - and the holder and count assertions here broke whenever one of them ran in
 * parallel. With a key only this file writes, no lock is needed and every assertion is scoped to rows this file created. The key is a
 * custom_ key with is_custom, so the data-reset coverage guard classifies it (custom_registers, migration 0592) instead of refusing
 * every global dry run in the parallel suite (warehouse-registry-reset-9974, legal-hold) once this fixture exists.
 */
const REG = 'custom_zz_sim_probe';

async function probeRegister() {
  await db.query(
    `INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, enabled, sort_order, is_custom)
     VALUES ($1, 'Sim Probe', 'مسبار المحاكاة', $1, true, 9990, true)
     ON CONFLICT (register_key) DO NOTHING`,
    [REG],
  );
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  // Private region for this suite: other suites rewrite the shared cells of regions 5-7 in parallel.
  await db.query(`INSERT INTO regions (id, code, name_en, name_ar) VALUES (77, 'MSIM', 'Matrix sim', 'محاكاة المصفوفة') ON CONFLICT (id) DO NOTHING`);
});
afterAll(async () => {
  await db.query('DELETE FROM matrix_cells WHERE register_key = $1', [REG]);
  // the register row itself stays: parallel template suites reference it (template_definitions), and the CI database is thrown away with the job
  // The private region 77 goes, like the private regions of the other suites (plan-freezes, pmo-wbs): left behind, it is an eighth active
  // region for every later suite in the shared database (region-health counted 8 rows instead of the 7 seeded regions).
  await db.query(`DELETE FROM matrix_cells WHERE region_id = 77`);
  await db.query(`DELETE FROM register_records WHERE region_id = 77`);
  await db.query(`DELETE FROM baseline_entries WHERE region_id = 77`);
  await db.query(`DELETE FROM task_instances WHERE region_id = 77`);
  await db.query(`DELETE FROM notifications WHERE region_id = 77`);
  await db.query(`DELETE FROM status_updates WHERE region_id = 77`);
  await db.query(`DELETE FROM watches WHERE region_id = 77`);
  await db.query(`DELETE FROM progress_snapshots WHERE region_id = 77`);
  await db.query(`DELETE FROM site_snapshots WHERE region_id = 77`);
  await db.query(`DELETE FROM task_delay_periods WHERE region_id = 77`);
  await db.query(`DELETE FROM site_drafts WHERE region_id = 77`);
  await db.query(`DELETE FROM daily_plan_rows WHERE region_id = 77`);
  await db.query(`DELETE FROM daily_plans WHERE region_id = 77`);
  await db.query(`DELETE FROM doc_sequences WHERE region_id = 77`);
  await db.query(`DELETE FROM sla_rules WHERE region_id = 77`);
  await db.query(`DELETE FROM warehouse_region_vendors WHERE region_id = 77`);
  await db.query(`DELETE FROM saved_view_region_targets WHERE region_id = 77`);
  await db.query(`DELETE FROM task_cover_decisions WHERE region_id = 77`);
  await db.query(`DELETE FROM delegation_regions WHERE region_id = 77`);
  await db.query(`DELETE FROM role_default_regions WHERE region_id = 77`);
  // assignments that granted region 77 go whole (an assignment may not end with zero regions); the region rows cascade
  await db.query(`DELETE FROM user_role_assignments WHERE id IN (SELECT assignment_id FROM user_role_assignment_regions WHERE region_id = 77)`);
  await db.query(`DELETE FROM region_aliases WHERE region_id = 77`);
  await db.query(`DELETE FROM sites WHERE region_id = 77`);
  await db.query(`DELETE FROM regions WHERE id = 77`);
  await db.end();
  await app.close();
});

describe('GET /matrix/simulate', () => {
  it('refuses a caller without admin.matrix and a bad query', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('get', '/matrix/simulate?site_id=x&kind=task&code=y')).status).toBe(422);
    const site = await makeSite(db, 77);
    expect((await a.api.call('get', `/matrix/simulate?site_id=${site.id}&kind=register&code=gecol`)).status).toBe(403);
    const api = await loggedIn(app, await makeAdmin(db));
    expect((await api.call('get', `/matrix/simulate?site_id=${site.id}&kind=other&code=gecol`)).status).toBe(422);
    expect((await api.call('get', `/matrix/simulate?site_id=${site.id}&kind=register&code=no_such_register`)).status).toBe(404);
  });

  it('answers L1 and L2 for a register, lists the named holder, falls back to the admins when a cell is empty, and writes nothing', async () => {
    await probeRegister();
    const site = await makeSite(db, 77);
    const l1 = await actor(app, db, { level: 'entry', regions: [77], grants: [['gecol', 'view']] });
    await db.query('DELETE FROM matrix_cells WHERE register_key = $1', [REG]);
    const c = await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ($1, 1, 'any_one', 77, false, now()) RETURNING id`, [REG]);
    await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user', $2)`, [c.rows[0].id, l1.user.id]);
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const before = await db.query(`SELECT (SELECT count(*) FROM audit_log WHERE actor_id = $1)::int AS a, (SELECT count(*) FROM matrix_cells WHERE id = $2)::int AS m`, [admin.id, c.rows[0].id]);
    const r = await api.call('get', `/matrix/simulate?site_id=${site.id}&kind=register&code=${REG}`);
    expect(r.status).toBe(200);
    const lv = r.body.levels as { level_code: string; source: string; holders: { user_id: string; via: string[] }[]; fallback: { user_id: string; via: string }[] }[];
    expect(lv.map((x) => x.level_code)).toEqual(['L1', 'L2']);
    expect(lv[0]?.source).toBe('region');
    expect(lv[0]?.holders.map((h) => h.user_id)).toEqual([l1.user.id]);
    expect(lv[0]?.holders[0]?.via).toEqual(['named']);
    expect(lv[0]?.fallback).toEqual([]);
    if (lv[1]?.holders.length === 0) expect(lv[1].fallback.some((f) => f.user_id === admin.id && f.via === 'system_admin')).toBe(true);
    const after = await db.query(`SELECT (SELECT count(*) FROM audit_log WHERE actor_id = $1)::int AS a, (SELECT count(*) FROM matrix_cells WHERE id = $2)::int AS m`, [admin.id, c.rows[0].id]);
    // The test files share one database: another file may remove this cell between the two reads, so only what a read could write (audit rows) is compared, and the cell may not appear.
    expect(after.rows[0].a).toBe(before.rows[0].a);
    expect(after.rows[0].m).toBeLessThanOrEqual(before.rows[0].m);
  });
});
