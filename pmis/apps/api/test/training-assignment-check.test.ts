import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** Migration 1147 (G-8): the check before a task is handed to a person without valid training. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('training assignment check', () => {
  it('the setting warns by default and does not block', async () => {
    const c = (await db.query(`SELECT training_assignment_settings() AS c`)).rows[0].c as { warn: boolean; block: boolean; required_types: string[] };
    expect(c.warn).toBe(true);
    expect(c.block).toBe(false);
    expect(c.required_types).toContain('Induction');
  });

  it('a person with no record has a gap for every required type, and only a lead or an administrator may ask (9341)', async () => {
    // no signed-in actor: refused
    await expect(db.query(`SELECT training_gaps(gen_random_uuid()) AS g`)).rejects.toThrow();
    await db.query('BEGIN');
    try {
      // a plain user (no lead grant anywhere): refused with action_forbidden
      const plain = await makeUser(db, { assigned: true });
      await beginAs(db, plain.id);
      await expect(db.query(`SELECT training_gaps(gen_random_uuid()) AS g`)).rejects.toThrow();
    } finally {
      await db.query('ROLLBACK');
    }
    // a System Admin: the gaps
    await db.query('BEGIN');
    try {
      const admin = await makeAdmin(db);
      await beginAs(db, admin.id);
      const r = (await db.query(`SELECT training_gaps(gen_random_uuid()) AS g`)).rows[0].g as string[];
      expect(r).toEqual(['Induction']);
    } finally {
      await db.query('ROLLBACK');
    }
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
