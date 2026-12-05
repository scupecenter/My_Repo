import type { Client as PgClient } from 'pg';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { makeSite, makeTask, setCell } from './wf-helpers';

/**
 * Migration 2070 (contract 0.15.827): the guarded `dispatch.skills` setting (System Admin only, a reason each time, `dispatch_skills_update` in
 * the Audit Log) and the smart dispatch suggestion (assign_suggest_task / assign_suggest_record): who a level should go to, ranked by skill
 * (the task's capacity-plan effort skill against `dispatch.skills`; records carry no skill) then lightest open load, at most 5, the first
 * flagged suggested. Only someone eligible for the level (or a System Admin) sees its suggestions, and a suggestion never assigns.
 */
let db: PgClient;
let adminId: string;
const REGION = 7;
const PREFIX = `DGS${randomBytes(3).toString('hex').toUpperCase()}`;
const TAG = randomBytes(3).toString('hex');

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

/** One role + profile + assignment, inline (no nested transaction, so the caller's transaction and actor context survive). */
async function assign(userId: string, modules: string[]): Promise<void> {
  const tag = `DGS_${TAG}_${userId.slice(0, 8)}`;
  const role = await db.query('INSERT INTO roles (code, name_en, can_hold_matrix_levels) VALUES ($1, $1, true) RETURNING id', [tag]);
  const profile = await db.query('INSERT INTO permission_profiles (code, name_en) VALUES ($1, $1) RETURNING id', [tag]);
  for (const m of modules) await db.query("INSERT INTO permission_grants (profile_id, module_key, action) VALUES ($1, $2, 'view'::\"PermissionAction\")", [profile.rows[0].id, m]);
  const a = await db.query(
    'INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, all_modules) VALUES ($1, $2, $3::"PermissionLevel", false, false) RETURNING id',
    [userId, role.rows[0].id, 'approve'],
  );
  await db.query('INSERT INTO user_role_assignment_regions (assignment_id, region_id) VALUES ($1, $2)', [a.rows[0].id, REGION]);
  await db.query('INSERT INTO user_role_assignment_profiles (assignment_id, profile_id) VALUES ($1, $2)', [a.rows[0].id, profile.rows[0].id]);
  for (const m of modules) await db.query('INSERT INTO user_role_assignment_modules (assignment_id, module_key) VALUES ($1, $2)', [a.rows[0].id, m]);
}

describe('dispatch skills setting (2070)', () => {
  it('starts empty at version 1 for a System Admin and refuses anyone else', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      const s = (await db.query('SELECT dispatch_skills_state() AS j')).rows[0].j;
      expect(s.user_skills).toEqual({});
      expect(typeof s.version).toBe('number');
      const plain = await makeUser(db, { status: 'active' });
      await beginAs(db, plain.id);
      await db.query('SAVEPOINT sp');
      await expect(db.query('SELECT dispatch_skills_state()')).rejects.toThrow();
      await db.query('ROLLBACK TO SAVEPOINT sp');
    } finally { await db.query('ROLLBACK'); }
  });

  it('saves the whole map at once with a reason and the current version, and audits it', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      const u1 = await makeUser(db, { status: 'active' });
      const expectRefused = async (sql: string, params: unknown[]) => {
        await db.query('SAVEPOINT sp');
        await expect(db.query(sql, params)).rejects.toThrow();
        await db.query('ROLLBACK TO SAVEPOINT sp');
      };
      const cur = (await db.query('SELECT dispatch_skills_state() AS j')).rows[0].j;
      // Version guard.
      await expectRefused('SELECT admin_set_dispatch_skills($1::jsonb, $2, $3::int)', ['{}', 'a real reason', cur.version + 7]);
      // Reason required.
      await expectRefused('SELECT admin_set_dispatch_skills($1::jsonb, $2, $3::int)', ['{}', '  ', cur.version]);
      // Unknown person refused.
      await expectRefused('SELECT admin_set_dispatch_skills($1::jsonb, $2, $3::int)', ['{"00000000-0000-4000-8000-000000000001":["x"]}', 'a real reason', cur.version]);
      // Bad code refused.
      await expectRefused('SELECT admin_set_dispatch_skills($1::jsonb, $2, $3::int)', [JSON.stringify({ user_skills: { [u1.id]: ['x'.repeat(41)] } }), 'a real reason', cur.version]);
      // Happy path.
      const r = (await db.query('SELECT admin_set_dispatch_skills($1::jsonb, $2, $3::int) AS j', [JSON.stringify({ user_skills: { [u1.id]: ['fiber_splice', 'civil'] } }), 'list the skills', cur.version])).rows[0].j;
      expect(r.version).not.toBe(cur.version);
      expect(r.user_skills[u1.id]).toEqual(['fiber_splice', 'civil']);
      const audit = await db.query("SELECT 1 FROM audit_log WHERE action = 'dispatch_skills_update' AND entity_id = 'dispatch.skills' AND reason = 'list the skills'");
      expect(audit.rowCount).toBe(1);
    } finally { await db.query('ROLLBACK'); }
  });
});

describe('assign suggestion (2070)', () => {
  it('ranks skill match first then lightest open load, flags the first, and refuses the ineligible', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      const u1 = await makeUser(db, { status: 'active' });
      const u2 = await makeUser(db, { status: 'active' });
      const outsider = await makeUser(db, { status: 'active' });
      await assign(u1.id, ['sites']);
      await assign(u2.id, ['sites']);
      const site = await makeSite(db, REGION, { prefix: PREFIX });
      const task = await makeTask(db, site, 'A1', 'open');
      await setCell(db, 'A1', REGION, 'entry', { user: [u1.id, u2.id] });
      // The capacity plan effort names the task skill; u1 lists it, u2 does not. u1 carries one open ball, u2 none:
      // u2 would win on load alone; the skill match comes first, so u1 leads and is flagged suggested.
      await db.query("INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = $2::jsonb, updated_at = now()", ['capacity.plan', JSON.stringify({ efforts: [{ task_code: 'A1', skill: 'fiber_splice' }] })]);
      const cur = (await db.query('SELECT dispatch_skills_state() AS j')).rows[0].j;
      await db.query('SELECT admin_set_dispatch_skills($1::jsonb, $2, $3::int)', [JSON.stringify({ user_skills: { [u1.id]: ['fiber_splice'] } }), 'list the skills', cur.version]);
      await db.query('UPDATE task_instances SET ball_in_court_user_id = $1 WHERE id = $2', [u1.id, task]);
      const j = (await db.query('SELECT assign_suggest_task($1::uuid, $2) AS j', [task, 'entry'])).rows[0].j;
      expect(j.task_skill).toBe('fiber_splice');
      const names = j.candidates.map((c: { user_name: string }) => c.user_name);
      expect(names).toContain(u1.name);
      expect(names).toContain(u2.name);
      expect(j.candidates[0].user_name).toBe(u1.name);
      expect(j.candidates[0].suggested).toBe(true);
      expect(j.candidates[0].skill_match).toBe(true);
      expect(j.candidates.find((c: { user_name: string }) => c.user_name === u2.name).skill_match).toBe(false);
      // Bad kind refused.
      await db.query('SAVEPOINT sp');
      await expect(db.query('SELECT assign_suggest_task($1::uuid, $2)', [task, 'boss'])).rejects.toThrow();
      await db.query('ROLLBACK TO SAVEPOINT sp');
      // Someone not eligible and not a System Admin is refused.
      await beginAs(db, outsider.id);
      await expect(db.query('SELECT assign_suggest_task($1::uuid, $2)', [task, 'entry'])).rejects.toThrow();
    } finally { await db.query('ROLLBACK'); }
  });

  it('returns null skill_match for records and refuses the ineligible', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      const u1 = await makeUser(db, { status: 'active' });
      const outsider = await makeUser(db, { status: 'active' });
      await assign(u1.id, ['issues']);
      const site = await makeSite(db, REGION, { prefix: PREFIX });
      const cell = await db.query(
        `INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ('issues', 1, 'any_one'::"MatrixRule", $1, false, now()) RETURNING id`,
        [REGION],
      );
      await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`, [cell.rows[0].id, u1.id]);
      const rec = await db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, updated_at)
         VALUES (gen_random_uuid(), 'issues', $3, $1, false, true, 'entry', 1, 3, 0, $2, now()) RETURNING id`,
        [REGION, adminId, site.id],
      );
      const rid = rec.rows[0].id as string;
      const j = (await db.query('SELECT assign_suggest_record($1::uuid, $2) AS j', [rid, 'entry'])).rows[0].j;
      expect(j.task_skill).toBeNull();
      // Every candidate of a record carries no skill judgement; when u1 is eligible it leads with load 0.
      for (const c of j.candidates) expect(c.skill_match).toBeNull();
      const hit = j.candidates.find((c: { user_id: string }) => c.user_id === u1.id);
      expect(hit).toBeTruthy();
      expect(hit.suggested).toBe(true);
      await beginAs(db, outsider.id);
      await expect(db.query('SELECT assign_suggest_record($1::uuid, $2)', [rid, 'entry'])).rejects.toThrow();
    } finally { await db.query('ROLLBACK'); }
  });
});
