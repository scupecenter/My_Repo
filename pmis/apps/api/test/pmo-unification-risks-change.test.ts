import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { beginAs, makeAdmin, makeUser, startApp, superDb } from './helpers';
import { addAssignment } from './wf-helpers';

/** Migration 12610 (Master decision 397, items 13+15): risks and change control are one central PMO register each,
 * two perspectives, mandatory project/plan/request/responsible/due linkage, no second register. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('PMO unification risks and change control (12610)', () => {
  it('marks the register PMO-owned, one register, two perspectives', async () => {
    const d = await db.query(
      `SELECT register_key, rules->>'owner_unit' AS owner_unit,
              rules->'pmo_unification'->>'one_register' AS one_register,
              rules->'pmo_unification'->>'project_filtered_view' AS filtered
       FROM register_definitions WHERE register_key IN ('risks','change_control') ORDER BY register_key`,
    );
    expect(d.rows).toHaveLength(2);
    for (const r of d.rows) {
      expect(r.owner_unit).toBe('PMO');
      expect(r.one_register).toBe('true');
      expect(r.filtered).toBe('true');
    }
  });

  it('seeds the mandatory linkage fields on the one register, required at submit', async () => {
    const f = await db.query(
      `SELECT register_key, code, required, in_list FROM register_fields
       WHERE register_key IN ('risks','change_control')
         AND code IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_user','due_date')`,
    );
    expect(f.rows).toHaveLength(10);
    // required=true is enforced by reg_validate at submit, so draft creation never breaks;
    // project_ref is in the list so each perspective can filter the one register by project.
    for (const r of f.rows) {
      expect(r.required).toBe(true);
      expect(r.in_list).toBe(r.code === 'project_ref');
    }
  });

  it('two projects on the one register, no leakage when isolation is on', async () => {
    const TAG = randomBytes(3).toString('hex').toUpperCase();
    // Same lock as project-isolation.test.ts: one suite at a time may change multi_project.config.
    await db.query('SELECT pg_advisory_lock(770601)');
    const prev = await db.query(`SELECT value FROM settings WHERE key = 'multi_project.config'`);
    const recordIds: string[] = [];
    const projectIds: string[] = [];
    try {
      const memberA = (await makeUser(db)).id;
      const memberB = (await makeUser(db)).id;
      const admin = (await makeAdmin(db)).id;
      await addAssignment(db, memberA, { grants: [['sites', 'view']] });
      await addAssignment(db, memberB, { grants: [['sites', 'view']] });
      const mkProject = async (code: string, member: string) => {
        const p = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, $1) RETURNING id`, [code])).rows[0].id as string;
        projectIds.push(p);
        await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)`, [p, member]);
        return p;
      };
      const codeA = `RA${TAG}`;
      const codeB = `RB${TAG}`;
      await mkProject(codeA, memberA);
      await mkProject(codeB, memberB);
      // One risks and one change_control record per project, site-less like real risks,
      // distinguished only by the mandatory project_ref linkage.
      for (const [key, code, creator] of [
        ['risks', codeA, memberA],
        ['risks', codeB, memberB],
        ['change_control', codeA, memberA],
        ['change_control', codeB, memberB],
      ] as const) {
        const r = await db.query(
          `INSERT INTO register_records (entity_id, register_key, is_global, state, created_by, data)
           VALUES (gen_random_uuid(), $1, true, 'entry', $2, $3::jsonb) RETURNING id`,
          [key, creator, JSON.stringify({ project_ref: code, risk_id: `${key}-${code}`, change_id: `${key}-${code}` })],
        );
        recordIds.push(r.rows[0].id as string);
      }
      // Fail-closed edges: an unlinked draft is visible to its creator only, and a bogus
      // project_ref is invisible to every non-admin, creator included.
      for (const [creator, data] of [
        [memberA, { risk_id: `risks-unlinked-${TAG}` }],
        [memberA, { project_ref: `NOPE${TAG}`, risk_id: `risks-bogus-${TAG}` }],
      ] as const) {
        const r = await db.query(
          `INSERT INTO register_records (entity_id, register_key, is_global, state, created_by, data)
           VALUES (gen_random_uuid(), 'risks', true, 'entry', $1, $2::jsonb) RETURNING id`,
          [creator, JSON.stringify(data)],
        );
        recordIds.push(r.rows[0].id as string);
      }
      await db.query(
        `INSERT INTO settings (key, value, description, updated_at)
         VALUES ('multi_project.config', '{"enabled":true,"isolation":true}'::jsonb, 'test', now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      );
      const seenAs = async (userId: string): Promise<string[]> => {
        await db.query('BEGIN');
        try {
          await beginAs(db, userId);
          await db.query('SET LOCAL ROLE sham_app');
          const r = await db.query(
            `SELECT register_key || ':' || coalesce(data ->> 'project_ref', '<unlinked>') AS k FROM register_records WHERE id = ANY($1::uuid[]) ORDER BY k`,
            [recordIds],
          );
          return r.rows.map((x) => x.k as string);
        } finally {
          await db.query('ROLLBACK');
        }
      };
      // memberA also sees its own unlinked draft; the bogus project_ref stays invisible.
      expect((await seenAs(memberA)).sort()).toEqual([`change_control:${codeA}`, 'risks:<unlinked>', `risks:${codeA}`].sort());
      expect((await seenAs(memberB)).sort()).toEqual([`change_control:${codeB}`, `risks:${codeB}`].sort());
      // PMO perspective: the admin reads all it is allowed, both projects on the one register.
      expect((await seenAs(admin)).sort()).toEqual([
        `change_control:${codeA}`,
        `change_control:${codeB}`,
        'risks:<unlinked>',
        `risks:NOPE${TAG}`,
        `risks:${codeA}`,
        `risks:${codeB}`,
      ].sort());
    } finally {
      if (recordIds.length) await db.query(`DELETE FROM register_records WHERE id = ANY($1::uuid[])`, [recordIds]);
      if (projectIds.length) {
        await db.query(`DELETE FROM project_members WHERE project_id = ANY($1::uuid[])`, [projectIds]);
        await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [projectIds]);
      }
      if (prev.rowCount === 1)
        await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'multi_project.config'`, [JSON.stringify(prev.rows[0].value)]);
      else await db.query(`DELETE FROM settings WHERE key = 'multi_project.config'`);
      await db.query('SELECT pg_advisory_unlock(770601)');
    }
  });
});
