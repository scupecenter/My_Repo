import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 4245 (I-7): goals / OKR + record-as-rich-page. A goal with a count key result over procurement, refreshed from two records;
 * health at 100% on_track. A record page saved twice (version 1, then 2) and read back. Everything in a rolled-back transaction.
 */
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
      await expect(db.query(
        `SELECT public.goal_key_result_save(NULL, $1::uuid, 'bad', NULL, 'sum', 1, 'procurement', 'pr_no', '{}'::jsonb, 'okr')`, [goal.id])).rejects.toThrow(/./);
      const site = await makeSite(db, REGION, { prefix: 'GOAL' });
      const ins = (pr: string) => db.query(
        `INSERT INTO public.register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
         VALUES (gen_random_uuid(), 'procurement', $1, $2, false, true, 'approved', 1, 3, 0, $3, $4::jsonb) RETURNING entity_id`,
        [site.id, REGION, adminId, JSON.stringify({ scope: 'CW', delivery: 'Outsourced', pr_no: pr, pr_date: '2026-01-05', order_status: 'Open' })]);
      const r1 = (await ins('PR-G1')).rows[0].entity_id;
      await ins('PR-G2');
      const ref = (await db.query(`SELECT public.goal_key_result_refresh($1::uuid) AS r`, [kr.id])).rows[0].r;
      expect(Number(ref.current)).toBe(2);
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
      await expect(db.query(`SELECT public.record_page_save($1::uuid, $2::jsonb, 'page')`, [r1, JSON.stringify(many)])).rejects.toThrow(/./);
      await db.query('ROLLBACK');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  });
});
