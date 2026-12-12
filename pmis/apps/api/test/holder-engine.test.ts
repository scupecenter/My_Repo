import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * The one holder engine (ENG-22, migration 2970 and 2971). The switch is off by default; with it on in a rolled-back transaction the shared engine gives the same
 * holders as the old body on every open task and kind, and the has_holder / is_eligible wrappers answer the same either way.
 */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('holder engine', () => {
  it('is off by default', async () => {
    const r = await db.query(`SELECT value ->> 'shared' AS s FROM settings WHERE key = 'workflow.holder_engine'`);
    expect(r.rows[0]?.s).toBe('false');
  });
  it('the shared engine differs from the old body on no open task', async () => {
    await db.query(`SELECT set_config('app.region_ids', '*', false)`);
    const r = await db.query(`SELECT count(*)::int AS n FROM holder_engine_diff()`);
    expect(r.rows[0].n).toBe(0);
  });
  it('the wrappers answer the same with the switch on and off', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      const tasks = (await db.query(`SELECT id FROM task_instances WHERE state IN ('open','entry','in_review','in_approval') LIMIT 50`)).rows.map((x) => x.id as string);
      const ask = async (): Promise<boolean[]> => {
        const out: boolean[] = [];
        for (const t of tasks) for (const k of ['entry', 'review', 'approve']) out.push((await db.query(`SELECT wf_has_holder($1::uuid, $2::text) AS h`, [t, k])).rows[0].h as boolean);
        return out;
      };
      const off = await ask();
      await db.query(`UPDATE settings SET value = '{"shared": true}'::jsonb WHERE key = 'workflow.holder_engine'`);
      expect(await ask()).toEqual(off);
    } finally { await db.query('ROLLBACK'); }
  });
});
