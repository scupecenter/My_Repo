import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, superDb } from './helpers';

/** Migration 9313: report_share_open is a pre-auth door (no signed-in caller). In-database proof that it opens nothing without a valid, live, switched-on link. */
let db: PgClient;
const ids: string[] = [];
const hash = (c: string) => c.repeat(64);

beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  if (ids.length) await db.query('DELETE FROM report_shares WHERE id = ANY($1::uuid[])', [ids]);
  await db.query(`UPDATE settings SET value = '{"enabled": false, "days": 3}'::jsonb WHERE key = 'reports.public_share'`);
  await db.end();
});

const open = async (h: string | null) => (await db.query('SELECT report_share_open($1::text) AS r', [h])).rows[0].r as { snapshot: unknown } | null;
const addShare = async (h: string, over: { expires?: string; revoked?: boolean } = {}) => {
  const u = await makeUser(db, { status: 'active' });
  const r = await db.query(
    `INSERT INTO report_shares (token_hash, report_key, as_of, snapshot, created_by, expires_at, revoked_at)
     VALUES ($1, 'proof', now(), '{"rows": []}'::jsonb, $2, now() + $3::interval, CASE WHEN $4::boolean THEN now() ELSE NULL END) RETURNING id`,
    [h, u.id, over.expires ?? '1 day', over.revoked ?? false],
  );
  ids.push(r.rows[0].id as string);
  return r.rows[0].id as string;
};

describe('report_share_open: pre-auth proof', () => {
  it('answers NULL for an empty, malformed or unknown hash', async () => {
    for (const h of [null, '', 'x', 'g'.repeat(64), 'a'.repeat(63), hash('e')]) expect(await open(h), String(h)).toBeNull();
  });

  it('answers NULL for a valid link while the switch is off, and does not count the open', async () => {
    await db.query(`UPDATE settings SET value = '{"enabled": false, "days": 3}'::jsonb WHERE key = 'reports.public_share'`);
    const id = await addShare(hash('a'));
    expect(await open(hash('a'))).toBeNull();
    expect((await db.query('SELECT open_count FROM report_shares WHERE id = $1', [id])).rows[0].open_count).toBe(0);
  });

  it('answers NULL for a revoked or expired link even when the switch is on', async () => {
    await db.query(`UPDATE settings SET value = '{"enabled": true, "days": 3}'::jsonb WHERE key = 'reports.public_share'`);
    await addShare(hash('b'), { revoked: true });
    await addShare(hash('c'), { expires: '-1 hour' });
    expect(await open(hash('b'))).toBeNull();
    expect(await open(hash('c'))).toBeNull();
  });

  it('opens a live link on a switched-on setting, and only that one', async () => {
    await addShare(hash('d'));
    expect(await open(hash('d'))).toMatchObject({ snapshot: { rows: [] } });
    expect(await open(hash('f'))).toBeNull();
  });
});
