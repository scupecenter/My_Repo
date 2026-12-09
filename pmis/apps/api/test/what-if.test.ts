import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/**
 * N-134 (migrations 2680, 2681): the what-if simulation. Off by default (404); a run never writes the plan; the adjustments move open milestones only; reads are
 * region-limited; saving needs the reassign grant; hide keeps the rows. Region 8.
 */
const REGION = 8;
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await db.query(`INSERT INTO regions (id, code, name_en) VALUES (8, 'TEST8', 'Test 8') ON CONFLICT (id) DO NOTHING`);
});
afterAll(async () => {
    // the shared database keeps its 7 seeded regions: drop this suite's region 8 and everything under it
    await db.query(`DELETE FROM procurement_records WHERE region_id = 8`);
    await db.query(`DELETE FROM baseline_entries WHERE region_id = 8`);
    await db.query(`DELETE FROM task_instances WHERE region_id = 8`);
    await db.query(`DELETE FROM notifications WHERE region_id = 8`);
    await db.query(`DELETE FROM status_updates WHERE region_id = 8`);
    await db.query(`DELETE FROM watches WHERE region_id = 8`);
    await db.query(`DELETE FROM progress_snapshots WHERE region_id = 8`);
    await db.query(`DELETE FROM site_snapshots WHERE region_id = 8`);
    await db.query(`DELETE FROM task_delay_periods WHERE region_id = 8`);
    await db.query(`DELETE FROM site_drafts WHERE region_id = 8`);
    await db.query(`DELETE FROM daily_plan_rows WHERE region_id = 8`);
    await db.query(`DELETE FROM daily_plans WHERE region_id = 8`);
    await db.query(`DELETE FROM doc_sequences WHERE region_id = 8`);
    await db.query(`DELETE FROM sla_rules WHERE region_id = 8`);
    await db.query(`DELETE FROM warehouse_region_vendors WHERE region_id = 8`);
    await db.query(`DELETE FROM saved_view_region_targets WHERE region_id = 8`);
    await db.query(`DELETE FROM task_cover_decisions WHERE region_id = 8`);
    await db.query(`DELETE FROM delegation_regions WHERE region_id = 8`);
    await db.query(`DELETE FROM role_default_regions WHERE region_id = 8`);
    // assignments that granted region 8 go whole (an assignment may not end with zero regions); the region rows cascade
    await db.query(`DELETE FROM user_role_assignments WHERE id IN (SELECT assignment_id FROM user_role_assignment_regions WHERE region_id = 8)`);
    await db.query(`DELETE FROM region_aliases WHERE region_id = 8`);
    await db.query(`DELETE FROM sites WHERE region_id = 8`);
    await db.query(`DELETE FROM regions WHERE id = 8`);
  await db.end();
  await app.close();
});


describe('what-if simulation', () => {
  it('is off by default, simulates without writing, scopes by region and keeps saved scenarios', async () => {
    const s = await makeSite(db, REGION);
    const v = 810000 + Math.floor(Math.random() * 100000);
    const bv = (await db.query(`INSERT INTO baseline_versions (version, label, status, approved_at) VALUES ($1, 'what-if test', 'approved', now()) RETURNING id`, [v])).rows[0].id;
    await db.query(`INSERT INTO baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date) VALUES ($1, $2, $3, 'MS1', '2099-01-10'), ($1, $2, $3, 'MS2', '2099-02-10')`, [bv, s.id, REGION]);
    const admin = await plainAdmin(app, db);
    const reader = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [REGION], modules: null });
    const outsider = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });
    const adj = [{ kind: 'supply_delay', days: 10 }];

    // the switch is off by default
    const off = await reader.api.call('post', '/what-if/run', { adjustments: adj });
    expect(off.status).toBe(404);
    expect((await reader.api.call('get', '/what-if/scenarios')).status).toBe(404);
    try {
      expect((await putUiFeatures(admin, { sections: { what_if: { enabled: true } }, reason: 'N-134 test' })).status).toBe(200);
      const before = (await db.query(`SELECT count(*)::int AS n FROM baseline_entries WHERE site_id = $1`, [s.id])).rows[0].n;

      // validation
      expect((await reader.api.call('post', '/what-if/run', { adjustments: [{ kind: 'supply_delay', days: 0 }] })).status).toBe(422);
      expect((await reader.api.call('post', '/what-if/run', { adjustments: [{ kind: 'warp' }] })).status).toBe(422);
      expect((await reader.api.call('post', '/what-if/run', { adjustments: [{ kind: 'shift', days: 3 }] })).status).toBe(422);
      expect((await reader.api.call('post', '/what-if/run', { adjustments: [{ kind: 'extra_crew', crews_pct: 101 }] })).status).toBe(422);

      // a supply delay of 10 days moves the open site 10 days; the plan is not written
      const run = await reader.api.call('post', '/what-if/run', { region_id: REGION, adjustments: adj });
      expect(run.status).toBe(200);
      const row = run.body.sites.find((x: { site_id: string }) => x.site_id === s.id);
      expect(row.delta).toBe(10);
      expect(row.sim_end).toBe('2099-02-20');
      expect(row.cur_end).toBe('2099-02-10');
      expect(run.body.source.kind).toBe('baseline');
      expect((await db.query(`SELECT count(*)::int AS n FROM baseline_entries WHERE site_id = $1`, [s.id])).rows[0].n).toBe(before);

      // a shift of MS2 only moves MS2 (the later milestone); extra crews shorten the time left
      const shift = await reader.api.call('post', '/what-if/run', { region_id: REGION, adjustments: [{ kind: 'shift', site_id: s.id, milestone_code: 'MS2', days: -5 }] });
      expect(shift.body.sites.find((x: { site_id: string }) => x.site_id === s.id).delta).toBe(-5);
      const crew = await reader.api.call('post', '/what-if/run', { region_id: REGION, adjustments: [{ kind: 'extra_crew', crews_pct: 100, site_id: s.id }] });
      expect(crew.body.sites.find((x: { site_id: string }) => x.site_id === s.id).delta).toBeLessThan(0);

      // another region sees nothing of the site
      const other = await outsider.api.call('post', '/what-if/run', { adjustments: adj });
      expect(other.status).toBe(200);
      expect(other.body.sites.some((x: { site_id: string }) => x.site_id === s.id)).toBe(false);

      // saved scenarios: a reader cannot save; an admin can; a stale version is refused; hide keeps the rows
      expect((await reader.api.call('post', '/what-if/scenarios', { name: 'x', region_id: REGION, adjustments: adj })).status).toBe(403);
      expect((await admin.api.call('post', '/what-if/scenarios', { name: '  ', region_id: REGION, adjustments: adj })).status).toBe(422);
      expect((await admin.api.call('post', '/what-if/scenarios', { name: 'x', region_id: REGION, adjustments: [] })).status).toBe(422);
      const made = await admin.api.call('post', '/what-if/scenarios', { name: 'Cable late', region_id: REGION, adjustments: adj });
      expect(made.status).toBe(201);
      const id = made.body.id as string;
      expect(made.body.version).toBe(1);
      const got = (await reader.api.call('get', `/what-if/scenarios/${id}`)).body;
      expect(got.adjustment_list).toEqual(adj);
      expect((await outsider.api.call('get', `/what-if/scenarios/${id}`)).status).toBe(404);
      const list = (await reader.api.call('get', '/what-if/scenarios')).body;
      expect(list.can_write).toBe(false);
      expect(list.items.some((x: { id: string }) => x.id === id)).toBe(true);
      expect((await admin.api.call('put', `/what-if/scenarios/${id}`, { name: 'Cable later', region_id: REGION, adjustments: [{ kind: 'supply_delay', days: 20 }], version: 7 })).status).toBe(412);
      const upd = await admin.api.call('put', `/what-if/scenarios/${id}`, { name: 'Cable later', region_id: REGION, adjustments: [{ kind: 'supply_delay', days: 20 }], version: 1 });
      expect(upd.status).toBe(200);
      expect(upd.body.version).toBe(2);
      expect((await reader.api.call('delete', `/what-if/scenarios/${id}`)).status).toBe(403);
      expect((await admin.api.call('delete', `/what-if/scenarios/${id}`)).status).toBe(204);
      expect((await reader.api.call('get', `/what-if/scenarios/${id}`)).status).toBe(404);
      expect((await db.query(`SELECT count(*)::int AS n FROM what_if_adjustments WHERE scenario_id = $1`, [id])).rows[0].n).toBe(1);
      const audit = await db.query(`SELECT action FROM audit_log WHERE entity_type = 'what_if_scenario' AND entity_id = $1 ORDER BY id`, [id]);
      expect(audit.rows.map((r: { action: string }) => r.action)).toEqual(['what_if_scenario_create', 'what_if_scenario_update', 'what_if_scenario_hide']);
    } finally {
      await putUiFeatures(admin, { sections: { what_if: { enabled: false } }, reason: 'N-134 test done' });
    }
  });
});


/**
 * The same rules, one per test, so a regression names its rule: supply_delay, shift, extra_crew, a done milestone never moves, region scope, 412 on a stale
 * version, 404 with the switch off and a run that writes nothing.
 */
describe('what-if rules, one at a time', () => {
  let s2: { id: string; code: string; region: number };
  let s3: { id: string; code: string; region: number };
  let admin: Awaited<ReturnType<typeof plainAdmin>>;
  let reader: Awaited<ReturnType<typeof actor>>;
  let outsider: Awaited<ReturnType<typeof actor>>;

  beforeAll(async () => {
    s2 = await makeSite(db, REGION);
    s3 = await makeSite(db, REGION);
    const v = 820000 + Math.floor(Math.random() * 100000);
    const bv = (await db.query(`INSERT INTO baseline_versions (version, label, status, approved_at) VALUES ($1, 'what-if focused', 'approved', now()) RETURNING id`, [v])).rows[0].id;
    await db.query(
      `INSERT INTO baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date)
       VALUES ($1, $2, $3, 'MS1', '2099-01-10'), ($1, $2, $3, 'MS2', '2099-02-10'), ($1, $4, $3, 'MS1', '2099-01-10'), ($1, $4, $3, 'MS2', '2099-02-10')`,
      [bv, s2.id, REGION, s3.id],
    );
    // s3's MS1 is done (approved, actual 2099-03-01): it is the site end and must never move
    await makeTask(db, s3, 'MS1', 'approved', { actualDate: '2099-03-01' });
    admin = await plainAdmin(app, db);
    reader = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [REGION], modules: null });
    outsider = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });
    await putUiFeatures(admin, { sections: { what_if: { enabled: true } }, reason: 'N-134 focused tests' });
  });

  afterAll(async () => {
    await db.query(`DELETE FROM what_if_adjustments WHERE scenario_id IN (SELECT id FROM what_if_scenarios WHERE name LIKE 'Focused%')`);
    await db.query(`DELETE FROM what_if_scenarios WHERE name LIKE 'Focused%'`);
    await putUiFeatures(admin, { sections: { what_if: { enabled: false } }, reason: 'N-134 focused tests done' });
  });

  it('answers 404 while the switch is off', async () => {
    try {
      await putUiFeatures(admin, { sections: { what_if: { enabled: false } }, reason: 'N-134 off check' });
      expect((await reader.api.call('post', '/what-if/run', { adjustments: [{ kind: 'supply_delay', days: 1 }] })).status).toBe(404);
      expect((await reader.api.call('get', '/what-if/scenarios')).status).toBe(404);
    } finally {
      await putUiFeatures(admin, { sections: { what_if: { enabled: true } }, reason: 'N-134 on again' });
    }
  });

  it('supply_delay moves every open milestone in scope later by the days', async () => {
    const run = await reader.api.call('post', '/what-if/run', { region_id: REGION, adjustments: [{ kind: 'supply_delay', days: 10 }] });
    expect(run.status).toBe(200);
    const row = run.body.sites.find((x: { site_id: string }) => x.site_id === s2.id);
    expect(row.delta).toBe(10);
    expect(row.cur_end).toBe('2099-02-10');
    expect(row.sim_end).toBe('2099-02-20');
    expect(run.body.source.kind).toBe('baseline');
  });

  it('shift moves that milestone and the later open ones only', async () => {
    const run = await reader.api.call('post', '/what-if/run', { region_id: REGION, adjustments: [{ kind: 'shift', site_id: s2.id, milestone_code: 'MS2', days: -5 }] });
    expect(run.status).toBe(200);
    const row = run.body.sites.find((x: { site_id: string }) => x.site_id === s2.id);
    expect(row.delta).toBe(-5);
    expect(row.sim_end).toBe('2099-02-05');
  });

  it('extra_crew shortens the time left on the open milestones', async () => {
    const run = await reader.api.call('post', '/what-if/run', { region_id: REGION, adjustments: [{ kind: 'extra_crew', crews_pct: 100, site_id: s2.id }] });
    expect(run.status).toBe(200);
    const row = run.body.sites.find((x: { site_id: string }) => x.site_id === s2.id);
    expect(row.delta).toBeLessThan(0);
  });

  it('a done milestone never moves', async () => {
    const run = await reader.api.call('post', '/what-if/run', { region_id: REGION, adjustments: [{ kind: 'supply_delay', days: 10 }] });
    expect(run.status).toBe(200);
    // s3's end is its done MS1 (2099-03-01): MS2 moving to 2099-02-20 stays under it, so the site does not change and is not listed (delta 0)
    expect(run.body.sites.some((x: { site_id: string }) => x.site_id === s3.id)).toBe(false);
    expect(run.body.totals.unchanged).toBeGreaterThanOrEqual(1);
  });

  it('limits the read to the caller regions', async () => {
    const run = await outsider.api.call('post', '/what-if/run', { adjustments: [{ kind: 'supply_delay', days: 10 }] });
    expect(run.status).toBe(200);
    expect(run.body.sites.some((x: { site_id: string }) => x.site_id === s2.id || x.site_id === s3.id)).toBe(false);
    expect(run.body.sites.some((x: { region_id: number }) => x.region_id === REGION)).toBe(false);
  });

  it('refuses a stale version with 412', async () => {
    const made = await admin.api.call('post', '/what-if/scenarios', { name: 'Focused cable late', region_id: REGION, adjustments: [{ kind: 'supply_delay', days: 10 }] });
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    expect((await admin.api.call('put', `/what-if/scenarios/${id}`, { name: 'Focused cable later', region_id: REGION, adjustments: [{ kind: 'supply_delay', days: 20 }], version: 7 })).status).toBe(412);
    const ok = await admin.api.call('put', `/what-if/scenarios/${id}`, { name: 'Focused cable later', region_id: REGION, adjustments: [{ kind: 'supply_delay', days: 20 }], version: 1 });
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBe(2);
  });

  it('a run writes nothing', async () => {
    const before = {
      entries: (await db.query(`SELECT count(*)::int AS n FROM baseline_entries WHERE region_id = $1`, [REGION])).rows[0].n,
      tasks: (await db.query(`SELECT count(*)::int AS n FROM task_instances WHERE region_id = $1`, [REGION])).rows[0].n,
      scenarios: (await db.query(`SELECT count(*)::int AS n FROM what_if_scenarios WHERE name LIKE 'Focused%'`)).rows[0].n,
      adjustments: (await db.query(`SELECT count(*)::int AS n FROM what_if_adjustments WHERE scenario_id IN (SELECT id FROM what_if_scenarios WHERE name LIKE 'Focused%')`)).rows[0].n,
    };
    const run = await reader.api.call('post', '/what-if/run', { region_id: REGION, adjustments: [{ kind: 'supply_delay', days: 10 }, { kind: 'extra_crew', crews_pct: 50 }] });
    expect(run.status).toBe(200);
    const after = {
      entries: (await db.query(`SELECT count(*)::int AS n FROM baseline_entries WHERE region_id = $1`, [REGION])).rows[0].n,
      tasks: (await db.query(`SELECT count(*)::int AS n FROM task_instances WHERE region_id = $1`, [REGION])).rows[0].n,
      scenarios: (await db.query(`SELECT count(*)::int AS n FROM what_if_scenarios WHERE name LIKE 'Focused%'`)).rows[0].n,
      adjustments: (await db.query(`SELECT count(*)::int AS n FROM what_if_adjustments WHERE scenario_id IN (SELECT id FROM what_if_scenarios WHERE name LIKE 'Focused%')`)).rows[0].n,
    };
    expect(after).toEqual(before);
  });
});
