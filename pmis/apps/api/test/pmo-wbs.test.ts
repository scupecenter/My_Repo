import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, plainAdmin } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/**
 * PMO-06 (migration 9648): the hierarchical WBS with what-if and resource-levelled scheduling. Off by default (404); a tree with levels and
 * dependencies; the critical path in working days (Sun-Thu) against the approved baseline; a simulation that never writes the plan; a level preview
 * against the capacity plan; reads are region-limited; saving needs the reassign grant; hide keeps the rows. Region 8.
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
    await db.query(`DELETE FROM pmo_schedule_runs WHERE site_id IN (SELECT id FROM sites WHERE region_id = 8)`);
    await db.query(`DELETE FROM pmo_wbs_dependencies WHERE from_node_id IN (SELECT id FROM pmo_wbs_nodes WHERE site_id IN (SELECT id FROM sites WHERE region_id = 8))`);
    await db.query(`DELETE FROM pmo_wbs_nodes WHERE site_id IN (SELECT id FROM sites WHERE region_id = 8)`);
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

/** The next Monday (YYYY-MM-DD) after today: always the second Monday of the level horizon. */
const nextMonday = () => {
  const d = new Date();
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  return d.toISOString().slice(0, 10);
};

describe('pmo wbs scheduling', () => {
  it('is off by default, keeps a tree with dependencies and a critical path, simulates and levels', async () => {
    const s = await makeSite(db, REGION);
    const v = 930000 + Math.floor(Math.random() * 100000);
    const bv = (await db.query(`INSERT INTO baseline_versions (version, label, status, approved_at) VALUES ($1, 'pmo-wbs test', 'approved', now()) RETURNING id`, [v])).rows[0].id;
    await db.query(`INSERT INTO baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date) VALUES ($1, $2, $3, 'MS1', '2099-01-05'), ($1, $2, $3, 'MS2', '2099-01-19')`, [bv, s.id, REGION]);
    const admin = await plainAdmin(app, db);
    const reader = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [REGION], modules: null });
    const outsider = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });

    // the switch is off by default
    expect((await reader.api.call('get', `/pmo-wbs/${s.id}/wbs`)).status).toBe(404);
    expect((await reader.api.call('post', `/pmo-wbs/${s.id}/simulate`, { adjustments: [] })).status).toBe(404);
    try {
      expect((await putUiFeatures(admin, { sections: { pmo_wbs: { enabled: true } }, reason: 'PMO-06 test' })).status).toBe(200);

      // a reader cannot save; the code and the duration are validated
      expect((await reader.api.call('post', `/pmo-wbs/${s.id}/wbs/nodes`, { code: 'A', name: 'Root', duration_days: 10 })).status).toBe(403);
      expect((await admin.api.call('post', `/pmo-wbs/${s.id}/wbs/nodes`, { code: 'bad code!', name: 'Root', duration_days: 10 })).status).toBe(422);
      expect((await admin.api.call('post', `/pmo-wbs/${s.id}/wbs/nodes`, { code: 'A', name: 'Root', duration_days: 0 })).status).toBe(422);

      // root Mon 2099-01-05, 10 working days: finish Sun 2099-01-18; child FS, 5 working days: finish Thu 2099-01-22
      const root = await admin.api.call('post', `/pmo-wbs/${s.id}/wbs/nodes`, { code: 'A', name: 'Root', milestone_code: 'MS1', planned_start: '2099-01-05', duration_days: 10, effort_days: 20, skill_code: 'carpentry' });
      expect(root.status).toBe(201);
      expect(root.body.level).toBe(1);
      const child = await admin.api.call('post', `/pmo-wbs/${s.id}/wbs/nodes`, { parent_id: root.body.id, code: 'A.1', name: 'Child', milestone_code: 'MS2', planned_start: '2099-01-19', duration_days: 5, effort_days: 10 });
      expect(child.status).toBe(201);
      expect(child.body.level).toBe(2);
      expect((await admin.api.call('post', `/pmo-wbs/${s.id}/wbs/nodes`, { code: 'A', name: 'Again', duration_days: 1 })).status).toBe(422);

      const tree = (await reader.api.call('get', `/pmo-wbs/${s.id}/wbs`)).body;
      expect(tree.nodes).toHaveLength(2);
      expect(tree.nodes.find((n: { code: string }) => n.code === 'A').baseline_date).toBe('2099-01-05');
      expect(tree.nodes.find((n: { code: string }) => n.code === 'A.1').level).toBe(2);
      expect(tree.nodes.find((n: { code: string }) => n.code === 'A.1').baseline_date).toBe('2099-01-19');
      expect(tree.can_write).toBe(false);
      expect(tree.dependencies).toEqual([]);
      expect((await outsider.api.call('get', `/pmo-wbs/${s.id}/wbs`)).status).toBe(404);

      const dep = await admin.api.call('post', `/pmo-wbs/${s.id}/wbs/dependencies`, { from_node_id: root.body.id, to_node_id: child.body.id, kind: 'FS', lag_days: 0 });
      expect(dep.status).toBe(201);
      expect((await admin.api.call('post', `/pmo-wbs/${s.id}/wbs/dependencies`, { from_node_id: child.body.id, to_node_id: root.body.id, kind: 'FS' })).status).toBe(422);

      const cpm = (await reader.api.call('get', `/pmo-wbs/${s.id}/cpm?baseline_version=${bv}`)).body;
      expect(cpm.finish).toBe('2099-01-22');
      expect(cpm.baseline_finish).toBe('2099-01-19');
      expect(cpm.variance_days).toBe(3);
      expect(cpm.critical_path).toEqual(['A', 'A.1']);
      expect(cpm.nodes.find((n: { code: string }) => n.code === 'A.1').state).toBe('critical');
      expect(cpm.nodes.find((n: { code: string }) => n.code === 'A.1').float_days).toBe(0);

      // a longer child moves the finish to Sun 2099-01-25; a stale version is refused
      expect((await admin.api.call('put', `/pmo-wbs/${s.id}/wbs/nodes/${child.body.id}`, { code: 'A.1', name: 'Child', milestone_code: 'MS2', planned_start: '2099-01-19', duration_days: 6, effort_days: 10, version: 7 })).status).toBe(412);
      const upd = await admin.api.call('put', `/pmo-wbs/${s.id}/wbs/nodes/${child.body.id}`, { code: 'A.1', name: 'Child', milestone_code: 'MS2', planned_start: '2099-01-19', duration_days: 6, effort_days: 10, version: 1 });
      expect(upd.status).toBe(200);
      expect(upd.body.version).toBe(2);
      expect((await reader.api.call('get', `/pmo-wbs/${s.id}/cpm?baseline_version=${bv}`)).body.finish).toBe('2099-01-25');

      // shifting the root by 5 working days moves both nodes by 7 calendar days; the plan is not written
      expect((await reader.api.call('post', `/pmo-wbs/${s.id}/simulate`, { adjustments: [{ kind: 'shift', days: 5 }] })).status).toBe(422);
      const sim = await reader.api.call('post', `/pmo-wbs/${s.id}/simulate`, { baseline_version_id: bv, adjustments: [{ kind: 'shift', node_id: root.body.id, days: 5 }] });
      expect(sim.status).toBe(200);
      expect(sim.body.totals.affected).toBe(2);
      expect(sim.body.totals.delta_days).toBe(7);
      expect(sim.body.totals.sim_finish).toBe('2099-02-01');
      expect(sim.body.critical_path).toEqual(['A', 'A.1']);
      expect((await db.query(`SELECT count(*)::int AS n FROM pmo_schedule_runs WHERE site_id = $1`, [s.id])).rows[0].n).toBe(1);
      expect((await db.query(`SELECT count(*)::int AS n FROM pmo_wbs_nodes WHERE site_id = $1 AND removed_at IS NULL`, [s.id])).rows[0].n).toBe(2);
      expect((await reader.api.call('post', `/pmo-wbs/${s.id}/simulate`, { scenario_id: '00000000-0000-0000-0000-000000000000' })).status).toBe(404);

      // the 2099 nodes fall outside the 12-week horizon: the weeks are there, the nodes are not
      const level = await reader.api.call('post', `/pmo-wbs/${s.id}/level`, {});
      expect(level.status).toBe(200);
      expect(level.body.weeks).toHaveLength(12);
      expect(level.body.levelled).toBe(true);
      expect(level.body.nodes).toEqual([]);
      expect(level.body.moves).toEqual([]);

      // a node with no live children or dependencies hides; a node with either does not
      expect((await admin.api.call('delete', `/pmo-wbs/${s.id}/wbs/nodes/${root.body.id}`)).status).toBe(409);
      expect((await admin.api.call('delete', `/pmo-wbs/${s.id}/wbs/dependencies/${dep.body.id}`)).status).toBe(204);
      expect((await admin.api.call('delete', `/pmo-wbs/${s.id}/wbs/nodes/${child.body.id}`)).status).toBe(204);
      expect((await admin.api.call('delete', `/pmo-wbs/${s.id}/wbs/nodes/${root.body.id}`)).status).toBe(204);
      expect((await reader.api.call('get', `/pmo-wbs/${s.id}/wbs`)).body.nodes).toEqual([]);
      const audit = await db.query(`SELECT action FROM audit_log WHERE entity_type = 'pmo_wbs_node' AND entity_id = $1 ORDER BY id`, [root.body.id]);
      expect(audit.rows.map((r: { action: string }) => r.action)).toEqual(['pmo_wbs_node_create', 'pmo_wbs_node_hide']);
    } finally {
      await putUiFeatures(admin, { sections: { pmo_wbs: { enabled: false } }, reason: 'PMO-06 test done' });
    }
  });

  it('carries the near-term nodes in the level preview', async () => {
    const s2 = await makeSite(db, REGION);
    const admin = await plainAdmin(app, db);
    const reader = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [REGION], modules: null });
    try {
      await putUiFeatures(admin, { sections: { pmo_wbs: { enabled: true } }, reason: 'PMO-06 level test' });
      const node = await admin.api.call('post', `/pmo-wbs/${s2.id}/wbs/nodes`, { code: 'B', name: 'Near', planned_start: nextMonday(), duration_days: 5, effort_days: 10, skill_code: 'carpentry' });
      expect(node.status).toBe(201);
      const level = await reader.api.call('post', `/pmo-wbs/${s2.id}/level`, {});
      expect(level.status).toBe(200);
      expect(level.body.weeks).toHaveLength(12);
      expect(level.body.nodes).toHaveLength(1);
      // the week of the node's Monday, found in the returned weeks (robust to a midnight date boundary between the runner and the database)
      const wi = level.body.weeks.indexOf(nextMonday());
      expect(wi).toBeGreaterThanOrEqual(0);
      expect(level.body.nodes[0].week).toBe(wi);
      expect(level.body.nodes[0].days).toBe(10);
      expect(level.body.skills.find((x: { skill: string }) => x.skill === 'carpentry').cells[wi].demand_days).toBe(10);
    } finally {
      await putUiFeatures(admin, { sections: { pmo_wbs: { enabled: false } }, reason: 'PMO-06 level test done' });
    }
  });
});
