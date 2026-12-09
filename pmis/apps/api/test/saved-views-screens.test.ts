import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';

/** The door (9505) refuses a bare session: this reads under the signed job context, in a transaction that is rolled back. */
const qj = async <T = Record<string, unknown>>(db: PgClient, text: string, params: unknown[] = []): Promise<T[]> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { via: 'job', jobName: 'test_door' });
    return (await db.query(text, params)).rows as T[];
  } finally {
    await db.query('ROLLBACK');
  }
};


/** Migration 0366: the new saved-view screens know their module (the region scope of shared views); the older screens keep theirs. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });
const mod = async (s: string) => (await qj<{ m: string | null }>(db, `SELECT sv_screen_module($1) AS m`, [s]))[0]!.m;

describe('sv_screen_module', () => {
  it('maps the Warehouse lists and the Library forms, keeps the earlier screens, leaves the personal lists without a module', async () => {
    for (const s of ['warehouse-items', 'warehouse-movements', 'warehouse-stock', 'warehouse-dispatch']) expect(await mod(s)).toBe('warehouse');
    expect(await mod('library-forms')).toBe('sites.documents');
    expect(await mod('library-archive')).toBe('sites.documents');
    expect(await mod('sites')).toBe('sites');
    expect(await mod('audit-log')).toBe('audit');
    expect(await mod('daily-plan')).toBe('daily_plan');
    expect(await mod('inbox')).toBeNull();
    expect(await mod('messages')).toBeNull();
  });
});
