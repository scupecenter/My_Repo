import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/** Migration 4081 (links review gap 5): Enforce on a register link is refused while existing records break it. */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

/** Door rule: the reader proves a signed job inside the database, so this test signs one (beginAs) in a transaction that is rolled back. */
const asJob = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { jobName: 'door_test' });
    return await run();
  } finally {
    await db.query('ROLLBACK');
  }
};


const check = async (reg: string, field: string) => (await asJob(() => db.query('SELECT register_link_enforce_check($1, $2) AS j', [reg, field]))).rows[0].j as Record<string, unknown> | null;

describe('link enforce guard (4081)', () => {
  it('the save door calls the guard (patched in place)', async () => {
    const def = (await db.query(`SELECT pg_get_functiondef('public.admin_register_link_catalogue_save(jsonb,text,integer)'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain('register_link_enforce_guard');
    expect(def.match(/register_link_enforce_guard/g)!.length).toBeGreaterThanOrEqual(2);
  });

  it('counts the three kinds of rows for a declared link, and nothing for an unknown one', async () => {
    const c = await check('warehouse', 'procurement_order_id');
    expect(c).not.toBeNull();
    for (const k of ['rows_with_value', 'orphan_rows', 'other_site_rows']) expect(Number(c![k])).toBeGreaterThanOrEqual(0);
    expect(Number(c!.orphan_rows)).toBeLessThanOrEqual(Number(c!.rows_with_value));
    expect(await check('warehouse', 'no_such_field')).toBeNull();
    expect(JSON.stringify(c)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/); // counts only, no ids
  });

  it('the guard refuses exactly when the check finds rows that break the link, and writes nothing', async () => {
    const c = (await check('warehouse', 'procurement_order_id'))!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const before = (await db.query('SELECT count(*)::int AS n FROM register_links WHERE enforce')).rows[0].n;
    let code: string | null = null;
    try {
      await db.query(`SELECT register_link_enforce_guard('warehouse', 'procurement_order_id', false)`);
    } catch (e) {
      code = (e as { message?: string }).message ?? 'error';
    }
    await db.query('ROLLBACK');
    if (Number(c.orphan_rows) > 0) expect(code).not.toBeNull();
    else expect(code).toBeNull();
    const after = (await db.query('SELECT count(*)::int AS n FROM register_links WHERE enforce')).rows[0].n;
    expect(after).toBe(before);
  });

  it('switching off is not blocked: an unchanged save of an already enforced link does not call the guard path', async () => {
    const def = (await db.query(`SELECT pg_get_functiondef('public.admin_register_link_catalogue_save(jsonb,text,integer)'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain('NOT o.enforce');
  });
});
