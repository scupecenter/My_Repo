import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb, beginAs } from './helpers';

/** G-16 (migration 3640): off by default, the writer validates, the closing is empty while off and a list while on. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

/** Runs one statement in a signed job context, committed (the shape of the scheduled jobs). */
async function asJob(c: Pick<PgClient, 'query'>, sql: string, jobName = 'test'): Promise<{ rows: Record<string, unknown>[] }> {
  await c.query('BEGIN');
  try {
    await beginAs(c, null, { via: 'job', jobName });
    const r = await c.query(sql);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  }
}

describe('stock follows handover', () => {
  it('is off by default with task D17 and tolerance 0', async () => {
    const c = (await asJob(db, `SELECT warehouse_handover_close_cfg() AS c`, 'test')).rows[0].c;
    expect(c).toEqual({ enabled: false, task: 'D17', tolerance: 0 });
  });

  it('the writer validates the body', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      for (const body of [`'{"enabled": true, "task": "D17"}'`, `'{"enabled": 1, "task": "D17", "tolerance": 0}'`, `'{"enabled": true, "task": "ZZZ", "tolerance": 0}'`,
        `'{"enabled": true, "task": "D17", "tolerance": -1}'`, `'{"enabled": true, "task": "D17", "tolerance": 0, "x": 1}'`]) {
        await db.query('SAVEPOINT s1');
        await expect(db.query(`SELECT admin_save_warehouse_handover_close(${body}::jsonb, 'try a bad value', 0)`)).rejects.toThrow();
        await db.query('ROLLBACK TO s1');
      }
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('derives nothing while off, and a switched-on reader returns a list', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      await beginAs(db, null, { via: 'job', jobName: 'test' });
      expect((await db.query(`SELECT warehouse_handover_close(NULL, 10) AS c`)).rows[0].c).toMatchObject({ enabled: false, items: [] });
      await db.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'true') WHERE key = 'warehouse.handover_close'`);
      const c = (await db.query(`SELECT warehouse_handover_close(NULL, 10) AS c`)).rows[0].c;
      expect(c.enabled).toBe(true);
      expect(Array.isArray(c.items)).toBe(true);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('pmis_app can run the reader and the writer', async () => {
    const r = await db.query(`SELECT has_function_privilege('pmis_app', 'warehouse_handover_close(uuid, integer)', 'EXECUTE') AS a, has_function_privilege('pmis_app', 'admin_save_warehouse_handover_close(jsonb, text, integer)', 'EXECUTE') AS b`);
    expect(r.rows[0]).toEqual({ a: true, b: true });
  });
});
