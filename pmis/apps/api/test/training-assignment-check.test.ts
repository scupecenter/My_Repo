import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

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

  it('a person with no record has a gap for every required type', async () => {
    const r = (await db.query(`SELECT training_gaps(gen_random_uuid()) AS g`)).rows[0].g as string[];
    expect(r).toEqual(['Induction']);
  });
});
