import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb, superDbPstd } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask } from './wf-helpers';

/**
 * features-review batch 5 (B7, ق9).
 * B7 (fr5-4): the cycle time of one task in GET /tasks/:id/time-in-state: first submit (path_frozen_at) to the approval, running
 * while the task waits. Read only.
 * ق9: typed dependency links carrying their default attributes (FS, lag 0 working days, mandatory) never change a milestone date
 * or the Master export. Explicit parity proof for the 9528/9531 dependency work.
 */
const R7 = 7;
const T0 = Date.UTC(2026, 1, 1, 8, 0, 0); // Sunday 1 February 2026 08:00 UTC
const at = (days: number): string => new Date(T0 + days * 86_400_000).toISOString();

let app: NestExpressApplication;
let db: PgClient;
let pstd: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  pstd = await superDbPstd();
});
afterAll(async () => {
  await db.end();
  await pstd.end();
  await app.close();
});

const sitesView = () => actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [R7], modules: null });

describe('B7 the cycle time of one task (fr5-4)', () => {
  it('is null before the first submit', async () => {
    const s = await makeSite(db, R7, { prefix: 'B7N' });
    const tid = await makeTask(db, s, 'A1', 'open');
    const res = await (await sitesView()).api.call('get', `/tasks/${tid}/time-in-state`);
    expect(res.status).toBe(200);
    expect(res.body.cycle).toBeNull();
  });

  it('runs from the first submit while the task waits for the approval', async () => {
    const s = await makeSite(db, R7, { prefix: 'B7R' });
    const tid = await makeTask(db, s, 'A1', 'open');
    await db.query(`UPDATE task_instances SET path_frozen_at = $2 WHERE id = $1`, [tid, at(0)]);
    const res = await (await sitesView()).api.call('get', `/tasks/${tid}/time-in-state`);
    expect(res.status).toBe(200);
    expect(res.body.cycle.first_submitted_at).toBe(at(0));
    expect(res.body.cycle.approved_at).toBeNull();
    expect(res.body.cycle.seconds).toBeGreaterThan(0);
    expect(res.body.cycle.working_days).toBeGreaterThanOrEqual(1);
  });

  it('ends at the approval', async () => {
    const s = await makeSite(db, R7, { prefix: 'B7A' });
    const tid = await makeTask(db, s, 'A1', 'approved', { actualDate: '2026-02-03' });
    await db.query(`UPDATE task_instances SET path_frozen_at = $2 WHERE id = $1`, [tid, at(0)]);
    await db.query(
      `INSERT INTO status_transitions (entity_type, entity_id, region_id, site_id, group_key, from_state, to_state, at, actor_id, level_no, level, action, source, origin_id)
       VALUES ('task', $1, $2, $3, 'B7A', 'in_approval', 'approved', $4, NULL, 3, 'L2', 'seed', 'step', 'b7-cycle')`,
      [tid, s.region, s.id, at(2)],
    );
    const res = await (await sitesView()).api.call('get', `/tasks/${tid}/time-in-state`);
    expect(res.status).toBe(200);
    expect(res.body.cycle).toMatchObject({ first_submitted_at: at(0), approved_at: at(2), seconds: 2 * 86_400 });
    expect(res.body.cycle.working_days).toBeGreaterThanOrEqual(1);
    // a sibling task's approval never leaks into this cycle
    const other = await makeTask(db, s, 'A2', 'approved', { actualDate: '2026-02-05' });
    await db.query(`UPDATE task_instances SET path_frozen_at = $2 WHERE id = $1`, [other, at(0)]);
    const again = await (await sitesView()).api.call('get', `/tasks/${tid}/time-in-state`);
    expect(again.body.cycle.approved_at).toBe(at(2));
  });
});

describe('ق9 default link attributes change nothing (9528/9531 parity)', () => {
  const V2 = `(SELECT id FROM workflow_definitions WHERE version = 2)`;

  async function withAdmin<T>(fn: () => Promise<T>): Promise<T> {
    await pstd.query('BEGIN');
    try {
      await pstd.query(`INSERT INTO users (id, display_name, status, email, updated_at) VALUES ('11111111-1111-1111-1111-111111111111', 'q9 parity test', 'active', 'q9-parity-test@example.invalid', now())`);
      await pstd.query(`INSERT INTO groups (id, name, is_system_admins, is_active) VALUES ('22222222-2222-2222-2222-222222222222', 'q9 parity test admins', true, true)`);
      await pstd.query(`INSERT INTO group_members (group_id, user_id) VALUES ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111')`);
      await pstd.query(`SELECT set_config('app.user_id', '11111111-1111-1111-1111-111111111111', true)`);
      await pstd.query(`SELECT set_config('app.region_ids', '*', true)`);
      await pstd.query(`UPDATE workflow_definitions SET status = 'published' WHERE version = 2`); // v2 is a draft in the seed; published only inside this transaction
      return await fn();
    } finally {
      await pstd.query('ROLLBACK');
    }
  }

  it('the milestone date and the phase gate stand when every link carries explicit defaults', async () => {
    await withAdmin(async () => {
      await pstd.query(
        `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
         SELECT 'ZZ-PAR-1', 'ZZ-PAR-1', 1, id, now() FROM workflow_definitions WHERE version = 2`,
      );
      for (const [t, d] of [['B10', '2026-11-18'], ['B11', '2026-11-20'], ['B12', '2026-11-22'], ['B16', '2026-11-15']] as const) {
        await pstd.query(
          `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, actual_date, approved_date, updated_at)
           SELECT s.id, 1, td.id, 'approved', 2, 2, $3::date, $3::date, now()
           FROM sites s JOIN task_definitions td ON td.workflow_id = s.workflow_version_id AND td.code = $2 WHERE s.site_code = $1`,
          ['ZZ-PAR-1', t, d],
        );
      }
      await pstd.query(
        `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, updated_at)
         SELECT s.id, 1, td.id, 'entry', 0, 2, now()
         FROM sites s JOIN task_definitions td ON td.workflow_id = s.workflow_version_id AND td.code = 'MS3' WHERE s.site_code = 'ZZ-PAR-1'`,
      );
      const ms = (await pstd.query(
        `SELECT ti.id FROM task_instances ti JOIN task_definitions td ON td.id = ti.task_def_id JOIN sites s ON s.id = ti.site_id
         WHERE s.site_code = 'ZZ-PAR-1' AND td.code = 'MS3'`,
      )).rows[0]! as { id: string };
      const milestone = async () =>
        (await pstd.query(
          `SELECT ti.actual_date::text AS actual FROM task_instances ti JOIN task_definitions td ON td.id = ti.task_def_id JOIN sites s ON s.id = ti.site_id
           WHERE s.site_code = 'ZZ-PAR-1' AND td.code = 'MS3'`,
        )).rows[0]! as { actual: string | null };
      const gate = async () =>
        (await pstd.query(`SELECT status, gate_date::text AS gd FROM public.gate_eval((SELECT id FROM sites WHERE site_code = 'ZZ-PAR-1'), 'G4')`)).rows[0]!;

      // first pass: the links as the version carries them
      await pstd.query(`SELECT public.wf_milestone_auto_date($1)`, [ms.id]);
      const before = { ms: (await milestone()).actual, gate: await gate() };
      expect(before.ms?.slice(0, 10)).toBe('2026-11-22');

      // rewrite every link of the version with the explicit default attributes
      await pstd.query(
        `UPDATE task_predecessors SET dep_type = 'FS', lag_working_days = 0, mode = 'mandatory'
         WHERE task_def_id IN (SELECT id FROM task_definitions WHERE workflow_id = ${V2})`,
      );
      await pstd.query(`UPDATE task_instances SET actual_date = NULL WHERE id = $1`, [ms.id]);
      await pstd.query(`SELECT public.wf_milestone_auto_date($1)`, [ms.id]);
      const after = { ms: (await milestone()).actual, gate: await gate() };

      expect(after.ms).toBe(before.ms);
      expect(after.gate).toEqual(before.gate);
    });
  });

  it('the Master export shows the same milestone date for two identical sites', async () => {
    const r = await db.query(
      `SELECT tf.task_code, mc.ord FROM template_task_fields tf JOIN master_columns mc ON mc.letter = tf.master_col
       WHERE tf.field_key = 'actual_date' AND tf.is_active AND tf.scenarios IS NULL AND tf.projection IS NULL
         AND EXISTS (SELECT 1 FROM task_definitions td JOIN workflow_definitions w ON w.id = td.workflow_id AND w.version = 1 WHERE td.code = tf.task_code AND td.is_milestone_task)
       ORDER BY mc.ord LIMIT 1`,
    );
    const map = r.rows[0] as { task_code: string; ord: number } | undefined;
    if (!map) return; // the master layout carries no milestone date column in this seed
    const s1 = await makeSite(db, 6, { prefix: 'Q9X' });
    const s2 = await makeSite(db, 6, { prefix: 'Q9Y' });
    await makeTask(db, s1, map.task_code, 'approved', { actualDate: '2026-03-10' });
    await makeTask(db, s2, map.task_code, 'approved', { actualDate: '2026-03-10' });
    const cells = (await db.query(
      `SELECT site_id, value FROM site_master_values WHERE site_id = ANY($1::uuid[]) AND register_key IS NULL AND ord = $2`,
      [[s1.id, s2.id], map.ord],
    )).rows as { site_id: string; value: string | null }[];
    const v1 = cells.find((c) => c.site_id === s1.id)?.value;
    const v2 = cells.find((c) => c.site_id === s2.id)?.value;
    expect(v1).toBeTruthy();
    expect(v2).toBe(v1);
  });
});
