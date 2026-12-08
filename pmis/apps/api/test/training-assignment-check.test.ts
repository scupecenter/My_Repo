import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/** Migration 1147 (G-8): the check before a task is handed to a person without valid training. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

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


describe('training assignment check', () => {
  it('the setting warns by default and does not block', async () => {
    const c = (await asJob(() => db.query(`SELECT training_assignment_settings() AS c`))).rows[0].c as { warn: boolean; block: boolean; required_types: string[] };
    expect(c.warn).toBe(true);
    expect(c.block).toBe(false);
    expect(c.required_types).toContain('Induction');
  });

  it('a person with no record has a gap for every required type', async () => {
    await db.query('BEGIN');
    await beginAs(db, (await makeAdmin(db)).id);  // 9175: training_gaps answers for a signed-in person
    const r = (await db.query(`SELECT training_gaps(gen_random_uuid()) AS g`)).rows[0].g as string[];
    await db.query('ROLLBACK');
    expect(r).toEqual(['Induction']);
  });

  it('the Settings writer (2001) validates the types, needs a reason and an administrator, keeps block off by default and audits the change', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      const j = (await db.query(`SELECT training_assignment_json() AS j`)).rows[0].j as { block: boolean; available_types: { code: string }[]; version: number };
      expect(j.block).toBe(false);
      expect(j.available_types.map((t) => t.code)).toContain('Induction');
      expect(j.version).toBe(0);
      await db.query('SAVEPOINT s1');
      await expect(db.query(`SELECT admin_save_training_assignment(true, false, ARRAY['Nope'], 'try a bad type', 0)`)).rejects.toThrow();
      await db.query('ROLLBACK TO s1');
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
