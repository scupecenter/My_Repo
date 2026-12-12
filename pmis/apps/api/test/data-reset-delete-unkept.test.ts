import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

let db: Pg;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('data_reset_delete_unkept table guard (9512)', () => {
  it('the accepted test table is one the reset plan deletes', async () => {
    const r = await db.query(`SELECT action FROM public.data_reset_plan() WHERE tbl = 'task_instances'`);
    expect(r.rows).toEqual([{ action: 'delete' }]);
  });

  it('rejects a table the reset plan only logs', async () => {
    await expect(db.query(`SELECT public.data_reset_delete_unkept('audit_log')`)).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining('reset-project-data: audit_log is not a deletable reset table'),
    });
  });

  it('rejects a table the plan does not know at all', async () => {
    await expect(db.query(`SELECT public.data_reset_delete_unkept('pg_authid')`)).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining('not a deletable reset table'),
    });
  });

  it('rejects a null table name', async () => {
    await expect(db.query(`SELECT public.data_reset_delete_unkept(NULL)`)).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining('not a deletable reset table'),
    });
  });

  it('accepts a deletable table and reaches the running-reset check', async () => {
    await expect(db.query(`SELECT public.data_reset_delete_unkept('task_instances')`)).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining('reset-project-data: only inside a running reset'),
    });
  });
});
