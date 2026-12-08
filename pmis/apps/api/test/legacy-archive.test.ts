import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * CLAUDE-2689-NOTE (U-18, migrations 3991 and 3992): the retired projection tables are MOVED to the closed schema legacy_archive with their rows,
 * not dropped. legacy_archive_move() is the one helper; this test runs it on a probe table (rows, a foreign key, a trigger, a policy, a grant) and
 * checks the rows survive and no application role can reach them. It also checks the thirteen real tables are in the archive and gone from public.
 */
let db: PgClient;
const T = 'zz_arch_probe';

beforeAll(async () => {
  db = await superDb();
  await db.query(`DROP TABLE IF EXISTS legacy_archive.${T}`);
  await db.query(`DROP TABLE IF EXISTS public.${T}`);
});
afterAll(async () => {
  await db.query(`DROP TABLE IF EXISTS legacy_archive.${T}`);
  await db.query(`DROP TABLE IF EXISTS public.${T}`);
  await db.end();
});

const APP_ROLES = `('pmis_app', 'sham_app')`;

describe('legacy archive', () => {
  it('moves a table with its rows, strips the foreign key, trigger, policy and every grant, and closes it to the app role', async () => {
    await db.query(`CREATE TABLE public.${T} (id int PRIMARY KEY, site_id uuid REFERENCES public.sites(id), note text)`);
    await db.query(`INSERT INTO public.${T} (id, site_id, note) VALUES (1, NULL, 'kept'), (2, NULL, 'kept too')`);
    await db.query(`CREATE FUNCTION public.${T}_trg() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$`);
    await db.query(`CREATE TRIGGER ${T}_t BEFORE INSERT ON public.${T} FOR EACH ROW EXECUTE FUNCTION public.${T}_trg()`);
    await db.query(`ALTER TABLE public.${T} ENABLE ROW LEVEL SECURITY`);
    await db.query(`CREATE POLICY p ON public.${T} FOR SELECT USING (true)`);
    await db.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT SELECT ON public.${T} TO pmis_app; END IF; IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN GRANT SELECT ON public.${T} TO sham_app; END IF; END $$`);

    await db.query(`SELECT public.legacy_archive_move('${T}')`);

    expect((await db.query(`SELECT to_regclass('public.${T}') AS r`)).rows[0].r).toBeNull();
    expect((await db.query(`SELECT id, note FROM legacy_archive.${T} ORDER BY id`)).rows).toEqual([{ id: 1, note: 'kept' }, { id: 2, note: 'kept too' }]);
    const meta = (await db.query(
      `SELECT pg_get_userbyid(c.relowner) AS owner, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
              (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'f') AS fks,
              (SELECT count(*)::int FROM pg_trigger g WHERE g.tgrelid = c.oid AND NOT g.tgisinternal) AS trigs,
              (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS pols,
              (SELECT count(*)::int FROM aclexplode(c.relacl) a WHERE a.grantee <> c.relowner) AS other_grants
       FROM pg_class c WHERE c.oid = 'legacy_archive.${T}'::regclass`,
    )).rows[0];
    expect(meta).toEqual({ owner: 'pmis_definer', rls: true, forced: true, fks: 0, trigs: 0, pols: 0, other_grants: 0 });
    const open = await db.query(
      `SELECT r.rolname FROM pg_roles r WHERE r.rolname IN ${APP_ROLES}
         AND (has_schema_privilege(r.rolname, 'legacy_archive', 'USAGE') OR has_table_privilege(r.rolname, 'legacy_archive.${T}', 'SELECT'))`,
    );
    expect(open.rows).toEqual([]);

    await db.query(`SELECT public.legacy_archive_move('${T}')`); // a second run changes nothing
    expect((await db.query(`SELECT count(*)::int AS n FROM legacy_archive.${T}`)).rows[0].n).toBe(2);
    await db.query(`DROP FUNCTION IF EXISTS public.${T}_trg() CASCADE`);
  });

  it('refuses a bad name and does not touch a table that is missing', async () => {
    await expect(db.query(`SELECT public.legacy_archive_move('Bad Name; drop table x')`)).rejects.toThrow(/bad table name/);
    await db.query(`SELECT public.legacy_archive_move('zz_no_such_table')`);
  });

  it('keeps the thirteen retired tables in legacy_archive and none in public', async () => {
    const names = ['meeting_actions', 'meetings', 'rf_design_records', 'acquisition_candidates', 'procurement_records', 'gecol_records', 'hlc_records', 'permit_records', 'quality_inspections', 'readiness_handover', 'as_built_records', 'issues', 'risks'];
    const r = await db.query(
      `SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND c.relname = ANY($1) AND n.nspname IN ('public', 'legacy_archive')`,
      [names],
    );
    const inArchive = r.rows.filter((x: { nspname: string }) => x.nspname === 'legacy_archive').map((x: { relname: string }) => x.relname).sort();
    expect(inArchive).toEqual([...names].sort());
    expect(r.rows.filter((x: { nspname: string }) => x.nspname === 'public')).toEqual([]);
  });
});
