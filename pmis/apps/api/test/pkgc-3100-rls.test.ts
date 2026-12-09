import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 9302 (package C, PR #3100): row-level security is enabled and forced and the application role holds no right on the closed tables. */
let db: Client;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('pr3100 tables are closed to the application role', () => {
  it.each(['stakeholder_portals'])('%s: RLS enabled and forced, pmis_app holds no privilege', async (t) => {
    const r = await db.query(
      `SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS frc,
              has_table_privilege('pmis_app', $1, 'SELECT') AS s, has_table_privilege('pmis_app', $1, 'INSERT') AS i, has_table_privilege('pmis_app', $1, 'UPDATE') AS u,
              has_table_privilege('pmis_app', $1, 'DELETE') AS d, has_table_privilege('pmis_app', $1, 'TRUNCATE') AS t
         FROM pg_class c WHERE c.oid = $1::regclass`,
      [t],
    );
    expect(r.rows[0]).toEqual({ rls: true, frc: true, s: false, i: false, u: false, d: false, t: false });
  });

  it('a direct read by the application role is refused', async () => {
    await db.query('BEGIN');
    try {
      await db.query('SET LOCAL ROLE pmis_app');
      await expect(db.query(`SELECT 1 FROM stakeholder_portals LIMIT 1`)).rejects.toMatchObject({ code: '42501' });
    } finally {
      await db.query('ROLLBACK');
    }
  });
});

describe('pr3100 the link token is stored as a hash only', () => {
  it('there is a token_hash column, no stored plaintext, and the open door finds a portal by the hash of its token', async () => {
    const token = 'pkgc3100-token-abcdefghijklmnop';
    const ins = await db.query(
      `INSERT INTO stakeholder_portals (token_hash, label, region_id, created_by) VALUES (encode(sha256(convert_to($1, 'UTF8')), 'hex'), 'pkgc test', 1, gen_random_uuid()) RETURNING id, token`,
      [token],
    );
    expect(ins.rows[0].token).toBeNull();
    const r = await db.query(`SELECT (stakeholder_portal_open($1::text)).id AS id, (stakeholder_portal_open('pkgc3100-wrong-token-abcdefghij')).id AS other`, [token]);
    expect(r.rows[0].id).toBe(ins.rows[0].id);
    expect(r.rows[0].other).toBeNull();
    await expect(db.query(`UPDATE stakeholder_portals SET token = 'plain-text-token' WHERE id = $1`, [ins.rows[0].id])).rejects.toMatchObject({ code: '23514' });
    await db.query(`DELETE FROM stakeholder_portals WHERE id = $1`, [ins.rows[0].id]);
  });
});
