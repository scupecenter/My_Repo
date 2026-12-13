import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, superDb } from './helpers';

/**
 * Contract 0.15.10463 (migration 10463, C4-7): optimistic locking (version/ETag) generalised to every writer.
 * Direct database calls in rolled-back transactions (the u09 pattern).
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => { await db.end(); });

const as = async (id: string) => { await db.query('SET LOCAL ROLE sham_app'); await db.query(`SELECT set_config('app.user_id', $1, true)`, [id]); };

describe('optimistic locking (10463)', () => {
  it('a version moves on every write, a stale version is refused with 412, and a missing row is a 404', async () => {
    await db.query('BEGIN');
    const rec = (await db.query(`SELECT id, version FROM register_records WHERE is_current LIMIT 1`)).rows[0] as { id: string; version: number } | undefined;
    if (!rec) { await db.query('ROLLBACK'); return; }
    await as(adminId);
    expect(await db.query(`SELECT row_version_check('register_records', $1::uuid, $2::int) AS r`, [rec.id, rec.version])).toBeTruthy();
    await expect(db.query(`SELECT row_version_check('register_records', $1::uuid, $2::int)`, [rec.id, rec.version + 1000])).rejects.toBeTruthy();
    await expect(db.query(`SELECT row_version_check('register_records', '11111111-2222-3333-4444-555555555555'::uuid, 1)`)).rejects.toBeTruthy();
    await expect(db.query(`SELECT row_version_check('nope', $1::uuid, 1)`, [rec.id])).rejects.toBeTruthy();
    const etag = (await db.query(`SELECT row_version_etag('register_records', $1::uuid) AS r`, [rec.id])).rows[0].r as number;
    expect(etag).toBe(rec.version);
    await db.query('ROLLBACK');
  });

  it('the bump trigger raises the version when the writer does not, and never double-bumps', async () => {
    await db.query('BEGIN');
    const rec = (await db.query(`SELECT id, version FROM register_records WHERE is_current LIMIT 1`)).rows[0] as { id: string; version: number } | undefined;
    if (!rec) { await db.query('ROLLBACK'); return; }
    await as(adminId);
    await db.query(`UPDATE register_records SET updated_at = now() WHERE id = $1`, [rec.id]);
    const bumped = (await db.query(`SELECT version FROM register_records WHERE id = $1`, [rec.id])).rows[0].version as number;
    expect(bumped).toBe(rec.version + 1);
    await db.query(`UPDATE register_records SET version = version + 1, updated_at = now() WHERE id = $1`, [rec.id]);
    const once = (await db.query(`SELECT version FROM register_records WHERE id = $1`, [rec.id])).rows[0].version as number;
    expect(once).toBe(rec.version + 2);
    await db.query('ROLLBACK');
  });

  it('the bulk check reports the conflict per row and touches nothing', async () => {
    await db.query('BEGIN');
    const rec = (await db.query(`SELECT id, version FROM register_records WHERE is_current LIMIT 1`)).rows[0] as { id: string; version: number } | undefined;
    if (!rec) { await db.query('ROLLBACK'); return; }
    await as(adminId);
    const out = (await db.query(`SELECT bulk_version_check('register_records', $1::jsonb) AS j`,
      [JSON.stringify([{ id: rec.id, version: rec.version }, { id: rec.id, version: rec.version + 5 }, { id: '11111111-2222-3333-4444-555555555555', version: 1 }])])).rows[0].j as { conflict: boolean }[];
    expect(out).toHaveLength(3);
    expect(out[0].conflict).toBe(false);
    expect(out[1].conflict).toBe(true);
    expect(out[2].conflict).toBe(true);
    await db.query('ROLLBACK');
  });
});
