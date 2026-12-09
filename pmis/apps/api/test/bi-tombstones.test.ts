import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { beginAs, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor } from './wf-helpers';

/**
 * Migration 1842: the generic tombstone table of the BI feed's deletions story (docs/spec/bi-feed-sync.md). bi_tombstone_record() writes one row per
 * (dataset, row_key); bi_tombstones_read() runs as the caller, so region RLS decides which deletions a reader sees, exactly as for rows.
 */
let app: NestExpressApplication;
let db: Pg;
let reg5: Actor;
let reg6: Actor;
const DS = 'bi_tomb_test';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  reg5 = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  reg6 = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [6], modules: null });
});
afterAll(async () => {
  await db.query('DELETE FROM bi_tombstones WHERE dataset = $1', [DS]);
  await db.end();
  await app.close();
});

/** Door rule: the reader proves a signed job inside the database, so this test signs one (beginAs) in a transaction that is committed (the rows are read back and cleaned up by the test). */
const asJob = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { jobName: 'bi_feed' });
    return await run();
  } finally {
    await db.query('COMMIT');
  }
};


/** Reads the tombstones of DS as the given user, on a raw pmis_app connection inside a transaction. */
async function readAs(userId: string, since: string | null = null): Promise<{ row_key: string; deleted_at: string }[]> {
  const c = new (await import('pg')).Client({ connectionString: process.env.TEST_DATABASE_URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    await beginAs(c, userId);
    return (await c.query('SELECT row_key::text, deleted_at::text FROM bi_tombstones_read($1, $2::timestamptz)', [DS, since])).rows;
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }
}

/** Runs fn in a transaction under a signed job context (job null: no context at all). */
async function asJob<T>(job: string | null, fn: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try {
    if (job) await beginAs(db, null, { via: 'job', jobName: job });
    const r = await fn();
    await db.query('COMMIT');
    return r;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
}

describe('BI feed doors prove their caller in the database (1841, 1842)', () => {
  it('bi_tombstone_record and bi_dataset_changed_emit refuse an unsigned session and accept a signed job context', async () => {
    await expect(asJob(null, () => db.query('SELECT bi_tombstone_record($1, $2, $3)', [DS, 'U-1', 5]))).rejects.toThrow(/permission denied/);
    await expect(asJob(null, () => db.query('SELECT bi_dataset_changed_emit($1)', [DS]))).rejects.toThrow(/permission denied/);
    await expect(asJob('expiry_radar', () => db.query('SELECT bi_tombstone_record($1, $2, $3)', [DS, 'U-1', 5]))).rejects.toThrow(/permission denied/);
    await expect(asJob('expiry_radar', () => db.query('SELECT bi_dataset_changed_emit($1)', [DS]))).rejects.toThrow(/permission denied/);
    await asJob('bi_feed', () => db.query('SELECT bi_dataset_changed_emit($1)', [DS]));
    expect((await q(db, 'SELECT 1 FROM bi_tombstones WHERE dataset = $1 AND row_key = $2', [DS, 'U-1'])).length).toBe(0);
  });
});

describe('BI tombstones (migration 1842)', () => {
  it('records one row per (dataset, row_key) and freshens it on a re-delete', async () => {
    await asJob('bi_feed', () => db.query('SELECT bi_tombstone_record($1, $2, $3)', [DS, 'S-1', 5]));
    await asJob('bi_feed', () => db.query('SELECT bi_tombstone_record($1, $2, $3)', [DS, 'S-2', 6]));
    await asJob('bi_feed', () => db.query('SELECT bi_tombstone_record($1, $2, $3)', [DS, 'G-1', null]));
    let rows = await q<{ row_key: string; deleted_at: string }>(db, 'SELECT row_key, deleted_at::text FROM bi_tombstones WHERE dataset = $1 ORDER BY row_key', [DS]);
    expect(rows.map((r) => r.row_key)).toEqual(['G-1', 'S-1', 'S-2']);
    const first = rows.find((r) => r.row_key === 'S-1')!.deleted_at;
    await asJob('bi_feed', () => db.query('SELECT bi_tombstone_record($1, $2, $3)', [DS, 'S-1', 5]));
    rows = await q(db, 'SELECT row_key, deleted_at::text FROM bi_tombstones WHERE dataset = $1 ORDER BY row_key', [DS]);
    expect(rows.length).toBe(3);
    expect(rows.find((r) => r.row_key === 'S-1')!.deleted_at >= first).toBe(true);
  });

  it('reads through the caller’s region RLS: own region and global, never another region', async () => {
    const r5 = await readAs(reg5.user.id);
    expect(r5.map((r) => r.row_key).sort()).toEqual(['G-1', 'S-1']);
    const r6 = await readAs(reg6.user.id);
    expect(r6.map((r) => r.row_key).sort()).toEqual(['G-1', 'S-2']);
  });

  it('honours the since watermark', async () => {
    const now = (await q<{ t: string }>(db, 'SELECT now()::text AS t'))[0]!.t;
    expect(await readAs(reg5.user.id, now)).toEqual([]);
    const all = await readAs(reg5.user.id, '2000-01-01T00:00:00Z');
    expect(all.map((r) => r.row_key).sort()).toEqual(['G-1', 'S-1']);
  });

  it('refuses a malformed dataset key on write and read', async () => {
    await expect(asJob('bi_feed', () => db.query('SELECT bi_tombstone_record($1, $2, $3)', ['Bad Key', 'S-9', 5]))).rejects.toThrow(/not a dataset key/);
    await expect(asJob('bi_feed', () => db.query('SELECT bi_tombstone_record($1, $2, $3)', [DS, '', 5]))).rejects.toThrow(/not a row key/);
    await expect(db.query('SELECT * FROM bi_tombstones_read($1)', ['Bad Key'])).rejects.toThrow();
  });
});
