import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 9301 (review points P-H3, P-L34): file_sources and link_types are seeded, never written by the application role; files_of() builds SQL from identifiers only. */
let db: Client;
let app: Client;
beforeAll(async () => {
  db = await superDb();
  app = new Client({ connectionString: process.env.DATABASE_URL });
  await app.connect();
});
afterAll(async () => {
  await app.end();
  await db.end();
});

describe('file_sources and link_types are closed to direct writes', () => {
  it.each(['file_sources', 'link_types'])('%s: pmis_app reads but holds no INSERT, UPDATE, DELETE or TRUNCATE', async (t) => {
    const r = await db.query(
      `SELECT has_table_privilege('pmis_app', $1, 'SELECT') AS s, has_table_privilege('pmis_app', $1, 'INSERT') AS i, has_table_privilege('pmis_app', $1, 'UPDATE') AS u,
              has_table_privilege('pmis_app', $1, 'DELETE') AS d, has_table_privilege('pmis_app', $1, 'TRUNCATE') AS t,
              c.relrowsecurity AS rls, c.relforcerowsecurity AS frc FROM pg_class c WHERE c.oid = $1::regclass`,
      [t],
    );
    expect(r.rows[0]).toEqual({ s: true, i: false, u: false, d: false, t: false, rls: true, frc: true });
  });

  it('a direct write by the application role is refused', async () => {
    await expect(app.query(`UPDATE file_sources SET name_en = 'x1'`)).rejects.toMatchObject({ code: '42501' });
    await expect(app.query(`DELETE FROM link_types`)).rejects.toMatchObject({ code: '42501' });
    await expect(app.query(`INSERT INTO link_types (code, name_en, from_kind, to_kind, source) VALUES ('zz_x', 'Zz', 'site', 'site', 'manual')`)).rejects.toMatchObject({ code: '42501' });
  });

  it('the catalogues stay readable to the application role and the three seeded sources still list', async () => {
    expect((await app.query(`SELECT count(*)::int AS n FROM file_sources`)).rows[0].n).toBeGreaterThanOrEqual(3);
    expect((await app.query(`SELECT count(*)::int AS n FROM link_types`)).rows[0].n).toBeGreaterThanOrEqual(1);
  });
});

describe('files_of builds its query from identifiers only', () => {
  it('a stored expression in an identifier column is refused by the table', async () => {
    const bad = `1) FROM x; SELECT pg_sleep(1); --`;
    await expect(db.query(`UPDATE file_sources SET name_column = $1 WHERE source = 'document_file'`, [bad])).rejects.toMatchObject({ code: '23514' });
    await expect(db.query(`UPDATE file_sources SET live_where = 't.id IS NOT NULL' WHERE source = 'document_file'`)).rejects.toMatchObject({ code: '23514' });
    await expect(db.query(`UPDATE file_sources SET live_null_columns = ARRAY['a) OR true --'] WHERE source = 'document_file'`)).rejects.toMatchObject({ code: '23514' });
  });

  it('the function text has no raw-expression branch and files_of still answers for every kind', async () => {
    const f = await db.query(`SELECT pg_get_functiondef('files_of(text,uuid)'::regprocedure) AS d`);
    expect(f.rows[0].d).not.toContain("~ '^[a-z_]+$'");
    expect(f.rows[0].d).not.toContain('live_where');
    for (const kind of ['document', 'snag', 'company']) {
      const r = await db.query(`SELECT files_of($1, '00000000-0000-4000-8000-000000000001'::uuid) AS j`, [kind]);
      expect(r.rows[0].j).toEqual([]);
    }
  });
});
