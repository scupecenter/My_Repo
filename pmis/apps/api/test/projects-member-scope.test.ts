import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** P-M11 (RLS side, migration 9183): the app role sees a project only as a member or System Admin, and cannot write projects. */
const CODE = `ZZ${randomBytes(3).toString('hex').toUpperCase()}`;
let db: PgClient;
let member: string;
let outsider: string;
let adminId: string;
let projectId: string;

beforeAll(async () => {
  db = await superDb();
  member = (await makeUser(db)).id;
  outsider = (await makeUser(db)).id;
  adminId = (await makeAdmin(db)).id;
  projectId = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'member scope test') RETURNING id`, [CODE])).rows[0].id;
  await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)`, [projectId, member]);
});
afterAll(async () => {
  await db.query(`DELETE FROM project_members WHERE project_id = $1`, [projectId]);
  await db.query(`DELETE FROM projects WHERE id = $1`, [projectId]);
  await db.end();
});

const seenAs = async (userId: string): Promise<number> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, userId);
    await db.query('SET LOCAL ROLE pmis_app');
    return (await db.query(`SELECT count(*)::int AS n FROM projects WHERE code = $1`, [CODE])).rows[0].n;
  } finally {
    await db.query('ROLLBACK');
  }
};

describe('projects are visible to their members (P-M11)', () => {
  it('a member and a System Admin see the project, an outsider does not', async () => {
    expect(await seenAs(member)).toBe(1);
    expect(await seenAs(adminId)).toBe(1);
    expect(await seenAs(outsider)).toBe(0);
  });
  it('pmis_app holds no write privilege on projects or project_members', async () => {
    for (const t of ['projects', 'project_members']) {
      for (const p of ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) {
        const r = await db.query(`SELECT has_table_privilege('pmis_app', $1, $2) AS ok`, [`public.${t}`, p]);
        expect(r.rows[0].ok, `${t} ${p}`).toBe(false);
      }
    }
  });
});
