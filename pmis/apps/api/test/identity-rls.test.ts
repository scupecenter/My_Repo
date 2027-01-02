import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * ARCH46-22 (12622): identity/delegation RLS is real, not nominal. 12315 gave
 * the ten identity tables SELECT USING (true): any app-role session, signed in
 * or not, read every user, assignment and delegation. Now: no verified actor
 * and no signed job = no rows; deleted/purged/break-glass users, expired or
 * future assignments, system-admin group roster and every delegation are
 * party/admin only; the eleventh child (assignment projects) is covered too.
 * Reads run as sham_app so the policies, not the superuser, decide.
 */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const TABLES = [
  'users', 'groups', 'group_members', 'delegations', 'delegation_grants', 'delegation_regions',
  'user_role_assignments', 'user_role_assignment_modules', 'user_role_assignment_profiles',
  'user_role_assignment_regions', 'user_role_assignment_projects',
];

describe('identity RLS (ARCH46-22, 12622)', () => {
  it('every identity/delegation table is enabled+forced with a non-true SELECT policy naming roles', async () => {
    const rows = (await db.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
              (SELECT string_agg(pg_get_expr(p.polqual, p.polrelid), ' | ') FROM pg_policy p
                WHERE p.polrelid = c.oid AND p.polcmd = 'r' AND NOT p.polpermissive) AS restrictive_qual,
              (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid AND p.polroles = '{0}') AS public_policies
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`,
      [TABLES],
    )).rows;
    expect(rows.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
    for (const r of rows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
      // The fail-closed condition must survive as a RESTRICTIVE policy (ANDed):
      // 9981 replays after 12622 on a fresh install and replaces the permissive
      // policy of user_role_assignment_projects with USING (true).
      expect(r.restrictive_qual, r.relname).toBeTruthy();
      expect(r.restrictive_qual.trim().toLowerCase(), r.relname).not.toBe('true');
      expect(r.public_policies, r.relname).toBe(0);
    }
  });

  it('no actor and no signed job reads nothing; an ordinary actor cannot read deleted users or others delegations', async () => {
    const actor = await makeUser(db, { status: 'active' });
    const other = await makeUser(db, { status: 'active' });
    const gone = await makeUser(db, { status: 'disabled' });
    await db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [gone.id]);
    const admin = await makeAdmin(db);
    const grp = (await db.query(
      `SELECT group_id AS id FROM group_members gm JOIN groups g ON g.id = gm.group_id
        WHERE gm.user_id = $1 AND g.is_system_admins LIMIT 1`, [admin.id],
    )).rows[0];
    expect(grp?.id).toBeTruthy();
    const deleg = (await db.query(
      `INSERT INTO delegations (from_user_id, target_kind, target_user_id, is_full, all_regions, valid_from)
       VALUES ($1, 'user', $2, true, true, now() - interval '1 hour') RETURNING id`,
      [admin.id, other.id],
    )).rows[0];

    await db.query('BEGIN');
    try {
      await db.query(`SET LOCAL ROLE sham_app`);
      // No verified context at all: fail closed on every identity table.
      await beginAs(db, null);
      for (const t of TABLES) {
        const n = Number((await db.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);
        expect(n, `${t} without actor`).toBe(0);
      }
      // Ordinary actor: directory of live users yes, deleted user no,
      // another person's delegation no, system-admin roster no.
      await beginAs(db, actor.id);
      const seen = (await db.query(`SELECT id::text AS id FROM users WHERE id = ANY($1::uuid[])`,
        [[actor.id, other.id, gone.id]])).rows.map((r) => r.id);
      expect(seen.sort()).toEqual([actor.id, other.id].sort());
      const dSeen = Number((await db.query(`SELECT count(*)::int AS n FROM delegations WHERE id = $1`, [deleg.id])).rows[0].n);
      expect(dSeen).toBe(0);
      const roster = Number((await db.query(
        `SELECT count(*)::int AS n FROM group_members WHERE group_id = $1`, [grp.id])).rows[0].n);
      expect(roster).toBe(0);
      // The delegation target reads their own delegation; the system admin reads all.
      await beginAs(db, other.id);
      expect(Number((await db.query(`SELECT count(*)::int AS n FROM delegations WHERE id = $1`, [deleg.id])).rows[0].n)).toBe(1);
      await beginAs(db, admin.id);
      expect(Number((await db.query(`SELECT count(*)::int AS n FROM delegations WHERE id = $1`, [deleg.id])).rows[0].n)).toBe(1);
      expect(Number((await db.query(`SELECT count(*)::int AS n FROM users WHERE id = $1`, [gone.id])).rows[0].n)).toBe(1);
      // The admin reads the roster (their own membership at least; the bootstrap admin is in it too).
      expect(Number((await db.query(`SELECT count(*)::int AS n FROM group_members WHERE group_id = $1 AND user_id = $2`, [grp.id, admin.id])).rows[0].n)).toBe(1);
      // Writes stay closed for the app role even with an actor (grants + policy).
      await db.query('SAVEPOINT idm_write');
      await expect(db.query(`UPDATE users SET display_name = 'x' WHERE id = $1`, [actor.id])).rejects.toBeTruthy();
      await db.query('ROLLBACK TO SAVEPOINT idm_write');
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
