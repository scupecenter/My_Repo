import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 4245 (I-7): goals / OKR + record-as-rich-page. A goal with a count key result over procurement, refreshed from two records;
 * health at 100% on_track. A record page saved twice (version 1, then 2) and read back. Everything in a rolled-back transaction.
 */
/** A statement that must fail, inside the test's transaction: a savepoint keeps the transaction usable afterwards. */
async function expectFails(c: PgClient, sql: string, params?: unknown[]): Promise<void> {
  await c.query('SAVEPOINT expect_fail');
  let failed = false;
  try { await c.query(sql, params); } catch { failed = true; }
  await c.query('ROLLBACK TO SAVEPOINT expect_fail');
  expect(failed).toBe(true);
}
const REGION = 7;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => { await db.end(); });

describe('goals and record pages (4245)', () => {
  it('creates a goal, refreshes its key result from the register, and versions a record page', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    try {
      const goal = (await db.query(
        `SELECT public.goal_save(NULL, 'Faster procurement', 'مشتريات أسرع', $1::uuid, '2026-Q1', NULL, 'active', 'okr') AS r`, [adminId])).rows[0].r;
      const kr = (await db.query(
        `SELECT public.goal_key_result_save(NULL, $1::uuid, 'CW procurements', NULL, 'count', 2, 'procurement', NULL, '{"scope":"CW"}'::jsonb, 'okr') AS r`, [goal.id])).rows[0].r;
      await expectFails(db, 
        `SELECT public.goal_key_result_save(NULL, $1::uuid, 'bad', NULL, 'sum', 1, 'procurement', 'pr_no', '{}'::jsonb, 'okr')`, [goal.id]);
      const site = await makeSite(db, REGION, { prefix: 'GOAL' });
      const ins = (pr: string) => db.query(
        `INSERT INTO public.register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
         VALUES (gen_random_uuid(), 'procurement', $1, $2, false, true, 'approved', 1, 3, 0, $3, $4::jsonb) RETURNING entity_id`,
        [site.id, REGION, adminId, JSON.stringify({ scope: 'CW', delivery: 'Outsourced', pr_no: pr, pr_date: '2026-01-05', order_status: 'Open' })]);
      const base = Number(((await db.query(`SELECT public.goal_key_result_refresh($1::uuid) AS r`, [kr.id])).rows[0].r).current);
      const r1 = (await ins('PR-G1')).rows[0].entity_id;
      await ins('PR-G2');
      const ref = (await db.query(`SELECT public.goal_key_result_refresh($1::uuid) AS r`, [kr.id])).rows[0].r;
      expect(Number(ref.current) - base).toBe(2);
      const health = (await db.query(`SELECT public.goal_health($1::uuid) AS r`, [goal.id])).rows[0].r;
      expect(Number(health.progress_pct)).toBe(100);
      expect(health.status).toBe('on_track');
      const link = (await db.query(`SELECT public.goal_link_save($1::uuid, 'record', $2::uuid, 'okr') AS r`, [goal.id, r1])).rows[0].r;
      expect(link.kind).toBe('record');
      const blocks = [{ type: 'heading', text: 'Notes' }, { type: 'paragraph', text: 'First note.' }];
      const p1 = (await db.query(`SELECT public.record_page_save($1::uuid, $2::jsonb, 'page') AS r`, [r1, JSON.stringify(blocks)])).rows[0].r;
      expect(p1.version).toBe(1);
      const got = (await db.query(`SELECT public.record_page_get($1::uuid) AS r`, [r1])).rows[0].r;
      expect(got.blocks).toEqual(blocks);
      const p2 = (await db.query(`SELECT public.record_page_save($1::uuid, $2::jsonb, 'page') AS r`, [r1, JSON.stringify([...blocks, { type: 'divider' }])])).rows[0].r;
      expect(p2.version).toBe(2);
      const many = Array.from({ length: 201 }, (_, i) => ({ type: 'paragraph', text: `p${i}` }));
      const p3 = (await db.query(`SELECT public.record_page_save($1::uuid, $2::jsonb, 'page') AS r`, [r1, JSON.stringify(many)])).rows[0].r;
      expect(p3.version).toBe(3);
      // one block over 20000 bytes, and a block address that is not http(s), are refused
      await expectFails(db, `SELECT public.record_page_save($1::uuid, $2::jsonb, 'page')`, [r1, JSON.stringify([{ type: 'paragraph', text: 'x'.repeat(20001) }])]);
      await expectFails(db, `SELECT public.record_page_save($1::uuid, $2::jsonb, 'page')`, [r1, JSON.stringify([{ type: 'embed', url: 'javascript:alert(1)' }])]);
      await db.query('ROLLBACK');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  });

  it('keeps the owner on update, gates reads (restricted by default, company wide by a switch) and limits who refreshes', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    try {
      const other = (await makeUser(db, {})).id;
      const parent = (await db.query(`SELECT public.goal_save(NULL, 'Company', NULL, $1::uuid, '2026', NULL, 'active', 'okr') AS r`, [adminId])).rows[0].r;
      const child = (await db.query(`SELECT public.goal_save(NULL, 'Team', NULL, $1::uuid, '2026-Q1', $2::uuid, 'active', 'okr') AS r`, [other, parent.id])).rows[0].r;
      const solo = (await db.query(`SELECT public.goal_save(NULL, 'Private', NULL, $1::uuid, '2026-Q2', NULL, 'draft', 'okr') AS r`, [adminId])).rows[0].r;
      const kr = (await db.query(`SELECT public.goal_key_result_save(NULL, $1::uuid, 'KR', NULL, 'count', 1, 'procurement', NULL, '{}'::jsonb, 'okr') AS r`, [solo.id])).rows[0].r;
      // a goal cannot sit under its own sub-goal
      await expectFails(db, `SELECT public.goal_save($1::uuid, 'Company', NULL, $2::uuid, '2026', $3::uuid, 'active', 'okr')`, [parent.id, adminId, child.id]);
      expect((await db.query(`SELECT public.goals_visibility_state() AS r`)).rows[0].r.org_wide).toBe(false);
      await beginAs(db, other);
      // the owner of the sub-goal sees it and the path up, not the unrelated goal
      const ids = (await db.query(`SELECT public.goal_tree() AS r`)).rows[0].r.map((g: any) => g.id);
      expect(ids).toContain(child.id);
      expect(ids).toContain(parent.id);
      expect(ids).not.toContain(solo.id);
      await expectFails(db, `SELECT public.goal_health($1::uuid)`, [solo.id]);
      await expectFails(db, `SELECT public.goal_key_result_refresh($1::uuid)`, [kr.id]);
      // an update that names no owner keeps the owner
      await db.query(`SELECT public.goal_save($1::uuid, 'Team renamed', NULL, NULL, '2026-Q1', $2::uuid, 'active', 'rename')`, [child.id, parent.id]);
      expect((await db.query(`SELECT owner_user_id FROM public.goals WHERE id = $1::uuid`, [child.id])).rows[0].owner_user_id).toBe(other);
      // company wide only through the switch
      await beginAs(db, adminId);
      await db.query(`SELECT public.admin_set_goals_visibility(true, 'company wide', NULL)`);
      await beginAs(db, other);
      expect((await db.query(`SELECT public.goal_tree() AS r`)).rows[0].r.map((g: any) => g.id)).toContain(solo.id);
      await db.query('ROLLBACK');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  });
});
