import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 9529 (F18.7): the grid_visits doors. Mark and read roundtrip, changes-since empty before the first visit,
 * a change after the visit listed without values, per-user isolation, the view-key rule, and the doors refusing an
 * anonymous caller. Everything in a rolled-back transaction.
 */
const REGION = 7;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => { await db.end(); });

describe('grid cell extras (9529)', () => {
  it('marks and reads a visit and lists the changes after it', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    try {
      const view = 'site-master:master';
      // empty before the first visit
      expect((await db.query(`SELECT public.grid_changes_since($1) AS j`, [view])).rows[0].j).toEqual([]);
      // mark, then read back
      const mark = (await db.query(`SELECT public.grid_visit_mark($1) AS j`, [view])).rows[0].j;
      expect(mark.view).toBe(view);
      expect((await db.query(`SELECT public.grid_visit_get($1) AS v`, [view])).rows[0].v).toBeTruthy();
      // a change older than the visit is not listed
      const site = await makeSite(db, REGION, { prefix: 'GVIS' });
      const audit = (await db.query(`INSERT INTO audit_log (action, entity_type, entity_id) VALUES ('grid_visit_probe', 'task', gen_random_uuid()::text) RETURNING id`)).rows[0].id;
      const taskId = '00000000-0000-4000-8000-000000000952';
      await db.query(
        `INSERT INTO audit_field_changes (audit_id, at, action, entity_type, entity_id, site_id, region_id, module_key, field)
         VALUES ($1, now() - interval '1 hour', 'grid_visit_probe', 'task', $2, $3, $4, 'sites', 'values:remark')`,
        [audit, taskId, site.id, REGION]);
      expect((await db.query(`SELECT public.grid_changes_since($1) AS j`, [view])).rows[0].j).toEqual([]);
      // a change after the visit is listed, without values
      await db.query(
        `INSERT INTO audit_field_changes (audit_id, at, action, entity_type, entity_id, site_id, region_id, module_key, field)
         VALUES ($1, now() + interval '1 minute', 'grid_visit_probe', 'task', $2, $3, $4, 'sites', 'values:remark')`,
        [audit, taskId, site.id, REGION]);
      const items = (await db.query(`SELECT public.grid_changes_since($1) AS j`, [view])).rows[0].j;
      expect(items.length).toBe(1);
      expect(items[0].task_id).toBe(taskId);
      expect(items[0].site_id).toBe(site.id);
      expect(items[0].field).toBe('values:remark');
      expect(items[0].new_value).toBeUndefined();
      // a second person has no visit of the view
      const other = (await makeUser(db)).id;
      await beginAs(db, other);
      expect((await db.query(`SELECT public.grid_visit_get($1) AS v`, [view])).rows[0].v).toBeNull();
      // the view-key rule
      await expect(db.query(`SELECT public.grid_visit_mark('BAD VIEW')`)).rejects.toThrow(/validation_failed|view/);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('refuses the doors without a signed-in person', async () => {
    await db.query('BEGIN');
    await beginAs(db, null);
    try {
      await expect(db.query(`SELECT public.grid_visit_get('site-master:master')`)).rejects.toMatchObject({ code: '42501' });
      await expect(db.query(`SELECT public.grid_visit_mark('site-master:master')`)).rejects.toMatchObject({ code: '42501' });
      await expect(db.query(`SELECT public.grid_changes_since('site-master:master')`)).rejects.toMatchObject({ code: '42501' });
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
