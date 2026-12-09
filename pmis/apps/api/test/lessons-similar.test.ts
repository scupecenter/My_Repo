import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 7111: lessons_similar(site, limit) is a read only, invoker function that answers an empty list for an unknown site. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('lessons_similar', () => {
  it('exists, runs as the caller and gives an empty list for an unknown site', async () => {
    const f = await db.query(`SELECT prosecdef FROM pg_proc WHERE proname = 'lessons_similar'`);
    expect(f.rows).toHaveLength(1);
    expect(f.rows[0].prosecdef).toBe(false);
    const r = await db.query(`SELECT lessons_similar('00000000-0000-0000-0000-000000000000'::uuid, 5) AS r`);
    expect(r.rows[0].r).toEqual([]);
  });
});
