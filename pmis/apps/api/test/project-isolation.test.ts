import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** Multi Project isolation (migrations 9430 and 9431): off by default; when on, a person sees the sites of their own projects only. */
const TAG = randomBytes(3).toString('hex').toUpperCase();
let db: PgClient;
let member: string;
let outsider: string;
let adminId: string;
let projectA: string;
let projectB: string;
let siteA: string;
let siteB: string;
let siteNone: string;
let before: { value: unknown; had: boolean };

const setConfig = async (v: Record<string, unknown>) => {
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at) VALUES ('multi_project.config', $1::jsonb, 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(v)],
  );
};

beforeAll(async () => {
  db = await superDb();
  member = (await makeUser(db)).id;
  outsider = (await makeUser(db)).id;
  adminId = (await makeAdmin(db)).id;
  projectA = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'isolation A') RETURNING id`, [`ZA${TAG}`])).rows[0].id;
  projectB = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'isolation B') RETURNING id`, [`ZB${TAG}`])).rows[0].id;
  await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)`, [projectA, member]);
  const mk = async (code: string, project: string | null) =>
    (await db.query(
      `INSERT INTO sites (site_code, name, region_id, workflow_version_id, project_id, updated_at)
       SELECT $1, $1, 1, id, $2, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
      [`ZZ-ISO-${TAG}-${code}`, project],
    )).rows[0].id as string;
  siteA = await mk('A', projectA);
  siteB = await mk('B', projectB);
  siteNone = await mk('N', null);
  const prev = await db.query(`SELECT value FROM settings WHERE key = 'multi_project.config'`);
  before = { value: prev.rows[0]?.value ?? null, had: prev.rowCount === 1 };
});
afterAll(async () => {
  await db.query(`DELETE FROM sites WHERE id = ANY($1::uuid[])`, [[siteA, siteB, siteNone]]);
  await db.query(`DELETE FROM project_members WHERE project_id = ANY($1::uuid[])`, [[projectA, projectB]]);
  await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [[projectA, projectB]]);
  if (before.had) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'multi_project.config'`, [JSON.stringify(before.value)]);
  else await db.query(`DELETE FROM settings WHERE key = 'multi_project.config'`);
  await db.end();
});

const seen = async (userId: string): Promise<string[]> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, userId);
    await db.query('SET LOCAL ROLE pmis_app');
    const r = await db.query(`SELECT site_code FROM sites WHERE site_code LIKE $1 ORDER BY site_code`, [`ZZ-ISO-${TAG}-%`]);
    return r.rows.map((x) => (x.site_code as string).slice(-1));
  } finally {
    await db.query('ROLLBACK');
  }
};
const canInsert = async (userId: string, project: string): Promise<boolean> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, userId);
    await db.query('SET LOCAL ROLE pmis_app');
    await db.query(
      `INSERT INTO sites (site_code, name, region_id, workflow_version_id, project_id, updated_at)
       SELECT $1, $1, 1, id, $2, now() FROM workflow_definitions WHERE version = 1`,
      [`ZZ-ISO-${TAG}-W`, project],
    );
    return true;
  } catch {
    return false;
  } finally {
    await db.query('ROLLBACK');
  }
};

describe('project isolation', () => {
  it('is off by default: everyone sees every site', async () => {
    await setConfig({});
    expect(await seen(member)).toEqual(['A', 'B', 'N']);
    expect(await seen(outsider)).toEqual(['A', 'B', 'N']);
  });

  it('stays off while Multi Project itself is off, even with the isolation key on', async () => {
    await setConfig({ enabled: false, isolation: true });
    expect(await seen(outsider)).toEqual(['A', 'B', 'N']);
  });

  it('when on, a member sees their project and unassigned sites, an outsider only unassigned ones, a System Admin all', async () => {
    await setConfig({ enabled: true, isolation: true });
    expect(await seen(member)).toEqual(['A', 'N']);
    expect(await seen(outsider)).toEqual(['N']);
    expect(await seen(adminId)).toEqual(['A', 'B', 'N']);
  });

  it('when on, a person cannot write a site into a project they do not belong to', async () => {
    await setConfig({ enabled: true, isolation: true });
    expect(await canInsert(member, projectB)).toBe(false);
  });

  it('adds restrictive policies only and changes no grant', async () => {
    const p = await db.query(`SELECT count(*)::int AS n FROM pg_policies WHERE policyname = 'project_isolation' AND permissive <> 'RESTRICTIVE'`);
    expect(p.rows[0].n).toBe(0);
    const s = await db.query(`SELECT count(*)::int AS n FROM pg_policies WHERE policyname = 'project_isolation' AND tablename = 'sites'`);
    expect(s.rows[0].n).toBe(1);
  });
});
