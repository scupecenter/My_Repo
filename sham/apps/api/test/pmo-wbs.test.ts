import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { releaseUiFeaturesLock, startApp, superDb, uiFeaturesLock } from './helpers';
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
let uiLock: PgClient;

beforeAll(async () => {
  // Serialise with the other suites that write the shared ui.features row (see helpers).
  uiLock = await uiFeaturesLock();
  app = await startApp();
  db = await superDb();
  await db.query(`INSERT INTO regions (id, code, name_en) VALUES (8, 'TEST8', 'Test 8') ON CONFLICT (id) DO NOTHING`);
}, 600_000);   // waiting for the ui.features lock can outlast the 120 s hook timeout
afterAll(async () => {
    // the shared database keeps its 7 seeded regions: drop this suite's region 8 and everything under it
    await db.query(`DELETE FROM pmo_schedule_runs WHERE site_id IN (SELECT id FROM sites WHERE region_id = 8)`);
    await db.query(`DELETE FROM pmo_wbs_raci WHERE node_id IN (SELECT id FROM pmo_wbs_nodes WHERE site_id IN (SELECT id FROM sites WHERE region_id = 8))`);
    await db.query(`DELETE FROM pmo_control_accounts WHERE site_id IN (SELECT id FROM sites WHERE region_id = 8)`);
    await db.query(`DELETE FROM pmo_structure_nodes WHERE site_id IN (SELECT id FROM sites WHERE region_id = 8)`);
    await db.query(`DELETE FROM notifications WHERE kind = 'wbs_assignment'`);
    await db.query(`DELETE FROM pmo_wbs_dependencies WHERE from_node_id IN (SELECT id FROM pmo_wbs_nodes WHERE site_id IN (SELECT id FROM sites WHERE region_id = 8))`);
    await db.query(`DELETE FROM pmo_wbs_nodes WHERE site_id IN (SELECT id FROM sites WHERE region_id = 8)`);
    // procurement_records was retired with the legacy registers: nothing to clean there.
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
  await releaseUiFeaturesLock(uiLock);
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
      expect(cpm.graph.cycle).toBe(null);
      expect(cpm.graph.critical_path_codes).toEqual(['A', 'A.1']);
      expect(cpm.graph.order_codes).toEqual(['A', 'A.1']);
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

  it('structures (9921): dictionary, coding, OBS/CBS/RBS/WPS, control account, RACI and the one workflow definition', async () => {
    const s3 = await makeSite(db, REGION);
    const admin = await plainAdmin(app, db);
    const reader = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [REGION], modules: null });
    const settings = {
      enabled: true,
      coding: { separator: '.', pad: 2, auto_code: false, max_depth: 6 },
      workflow: {
        sequence: [{ code: 'S1', name_en: 'Design', name_ar: 'التصميم', order: 1 }],
        phases: [{ code: 'P1', name_en: 'Phase one', order: 1 }],
        gates: [{ code: 'G1', name_en: 'Gate one', order: 1 }],
        milestones: [{ code: 'M1', name_en: 'Milestone one', order: 1 }],
        tasks: [{ code: 'T1', name_en: 'Task one', order: 1 }],
      },
      require_dictionary: true, require_owner: true, require_raci_accountable: true, require_control_account: true,
      notify: { owner: true, raci: true, cam: true },
      structure_kinds: ['obs', 'cbs', 'rbs', 'wps'],
    };
    try {
      await putUiFeatures(admin, { sections: { pmo_wbs: { enabled: true } }, reason: '9921 test' });
      // off by default: the structures door answers 404 until the settings switch is on
      expect((await reader.api.call('get', `/pmo-wbs/${s3.id}/dictionary`)).status).toBe(404);
      const dup = structuredClone(settings);
      dup.workflow.gates.push({ code: 'G1', name_en: 'Gate again', order: 2 });
      expect((await admin.api.call('put', `/pmo-wbs/${s3.id}/structures/settings`, { settings: dup, reason: '9921 dup' })).status).toBe(422);
      const saved = await admin.api.call('put', `/pmo-wbs/${s3.id}/structures/settings`, { settings, reason: '9921 enable' });
      expect(saved.status).toBe(200);
      expect(saved.body.settings.enabled).toBe(true);

      const n1 = await admin.api.call('post', `/pmo-wbs/${s3.id}/wbs/nodes`, { code: '01', name: 'Root', duration_days: 5 });
      const n3 = await admin.api.call('post', `/pmo-wbs/${s3.id}/wbs/nodes`, { code: '03', name: 'Third', duration_days: 5 });
      expect(n1.status).toBe(201); expect(n3.status).toBe(201);
      const next = await reader.api.call('get', `/pmo-wbs/${s3.id}/coding/next`);
      expect(next.body.code).toBe('04');
      expect(next.body.within_max_depth).toBe(true);

      for (const kind of ['obs', 'cbs', 'rbs', 'wps']) {
        const r = await admin.api.call('post', `/pmo-wbs/${s3.id}/structures/nodes`,
          { node: { structure_kind: kind, code: `${kind.toUpperCase()}1`, name_en: `${kind} one` }, reason: '9921 structure' });
        expect(r.status).toBe(201);
      }
      const ca = await admin.api.call('post', `/pmo-wbs/${s3.id}/control-accounts`,
        { account: { code: 'CA1', name_en: 'Account one', wbs_node_id: n1.body.id, obs_code: 'OBS1', cbs_code: 'CBS1',
            cam_id: reader.user.id, budget_amount: 100, budget_currency: 'USD', earned_value_method: 'percent_complete' },
          reason: '9921 account' });
      expect(ca.status).toBe(201);
      expect((await admin.api.call('post', `/pmo-wbs/${s3.id}/control-accounts`,
        { account: { code: 'CA2', name_en: 'Dangling', obs_code: 'NOPE' }, reason: '9921 dangling' })).status).toBe(422);

      const structure = {
        node_kind: 'work_package', dictionary_description: 'Root work', dictionary_includes: 'All of it',
        dictionary_excludes: 'Nothing else', acceptance_criteria: 'Signed off', owner_id: reader.user.id,
        obs_code: 'OBS1', cbs_code: 'CBS1', rbs_code: 'RBS1', wps_code: 'WPS1', control_account_code: 'CA1',
        workflow_step_code: 'S1', phase_code: 'P1', gate_code: 'G1', milestone_code: 'M1', task_ref: 'T1',
        budget_amount: 100, budget_currency: 'USD',
        raci: [{ user_id: reader.user.id, role: 'A' }, { user_id: admin.user.id, role: 'R' }],
      };
      expect((await admin.api.call('put', `/pmo-wbs/${s3.id}/wbs/nodes/${n1.body.id}/structure`,
        { structure: { ...structure, gate_code: 'NOPE' }, reason: '9921 bad gate' })).status).toBe(422);
      expect((await admin.api.call('put', `/pmo-wbs/${s3.id}/wbs/nodes/${n1.body.id}/structure`,
        { structure: { ...structure, obs_code: 'NOPE' }, reason: '9921 bad obs' })).status).toBe(422);
      const assigned = await admin.api.call('put', `/pmo-wbs/${s3.id}/wbs/nodes/${n1.body.id}/structure`,
        { structure, reason: '9921 assign' });
      expect(assigned.status).toBe(200);

      const dict = (await reader.api.call('get', `/pmo-wbs/${s3.id}/dictionary`)).body;
      const entry = dict.dictionary.find((d: { code: string }) => d.code === '01');
      expect(entry.dictionary_description).toBe('Root work');
      expect(entry.milestone_code).toBe('M1');
      expect(entry.workflow_step_code).toBe('S1');
      expect(entry.wps_code).toBe('WPS1');
      expect(entry.raci).toHaveLength(2);
      const structures = (await reader.api.call('get', `/pmo-wbs/${s3.id}/structures`)).body;
      expect(structures.structures).toHaveLength(4);
      expect(structures.control_accounts).toHaveLength(1);
      const notes = await db.query(
        `SELECT count(*)::int AS n FROM notifications WHERE kind = 'wbs_assignment' AND user_id = $1`, [reader.user.id]);
      expect(notes.rows[0].n).toBeGreaterThanOrEqual(1);
    } finally {
      const cur = (await admin.api.call('get', `/pmo-wbs/${s3.id}/structures/settings`)).body;
      if (cur?.settings?.enabled) {
        await admin.api.call('put', `/pmo-wbs/${s3.id}/structures/settings`,
          { settings: { ...cur.settings, enabled: false }, reason: '9921 test done', version: cur.version });
      }
      await putUiFeatures(admin, { sections: { pmo_wbs: { enabled: false } }, reason: '9921 test done' });
    }
  });
});
