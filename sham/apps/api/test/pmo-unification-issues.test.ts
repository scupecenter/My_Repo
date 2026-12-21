import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { beginAs, makeUser, startApp, superDb } from './helpers';
import { addAssignment } from './wf-helpers';

/** Migration 12611 (Master decision 397, items 14): issues and quality are one central PMO register each,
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

describe('PMO unification issues and quality (12611)', () => {
  it('marks the register PMO-owned, one register, two perspectives', async () => {
    const d = await db.query(
      `SELECT register_key, rules->>'owner_unit' AS owner_unit,
              rules->'pmo_unification'->>'one_register' AS one_register,
              rules->'pmo_unification'->>'project_filtered_view' AS filtered
       FROM register_definitions WHERE register_key IN ('issues','quality') ORDER BY register_key`,
    );
    expect(d.rows).toHaveLength(2);
    for (const r of d.rows) {
      expect(r.owner_unit).toBe('PMO');
      expect(r.one_register).toBe('true');
      expect(r.filtered).toBe('true');
    }
  });

  it('seeds the mandatory linkage fields on the one register, required and site-scoped', async () => {
    const f = await db.query(
      `SELECT register_key, code, required FROM register_fields
       WHERE register_key IN ('issues','quality')
         AND code IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_user','due_date')`,
    );
    expect(f.rows).toHaveLength(10);
    for (const r of f.rows) expect(r.required, `${r.register_key}.${r.code}`).toBe(true);
    const d = await db.query(
      `SELECT register_key, site_scoped FROM register_definitions WHERE register_key IN ('issues','quality')`,
    );
    expect(d.rows).toHaveLength(2);
    for (const r of d.rows) expect(r.site_scoped).toBe(true);
  });

  it('refuses submission without the full linkage and accepts it with it (reg_validate)', async () => {
    const site = (await db.query(`SELECT id, region_id FROM sites ORDER BY site_code LIMIT 1`)).rows[0];
    const linkage = ['project_ref', 'plan_item_ref', 'pmo_request_ref', 'responsible_user', 'due_date'];
    const mk = async (key: string, data: Record<string, unknown>) =>
      (
        await db.query(
          `INSERT INTO register_records (entity_id, register_key, site_id, region_id, state, data)
           VALUES (gen_random_uuid(), $1, $2, $3, 'entry', $4::jsonb) RETURNING id`,
          [key, site.id, site.region_id, JSON.stringify(data)],
        )
      ).rows[0].id as string;
    const requiredPaths = async (id: string) => {
      const errs = (await db.query(`SELECT public.reg_validate($1) AS errs`, [id])).rows[0].errs as {
        path: string;
        code: string;
      }[];
      return errs.filter((e) => e.code === 'required').map((e) => e.path);
    };
    const ids: string[] = [];
    try {
      for (const key of ['issues', 'quality']) {
        const bare = await mk(key, key === 'issues' ? { pending_issue: 'x' } : { record_code: 'x' });
        ids.push(bare);
        const missing = await requiredPaths(bare);
        for (const code of linkage) expect(missing, `${key}.${code}`).toContain(`/data/${code}`);
        const full = await mk(key, {
          ...(key === 'issues' ? { pending_issue: 'x' } : { record_code: 'x' }),
          project_ref: 'P1',
          plan_item_ref: 'PLAN-1',
          pmo_request_ref: 'REQ-1',
          responsible_user: '00000000-0000-4000-8000-000000000001',
          due_date: '2027-01-01',
        });
        ids.push(full);
        const present = await requiredPaths(full);
        for (const code of linkage) expect(present, `${key}.${code}`).not.toContain(`/data/${code}`);
      }
    } finally {
      await db.query(`DELETE FROM register_records WHERE id = ANY($1::uuid[])`, [ids]);
    }
  });

  it('isolates two projects: a member of one sees its issues/quality records only, an outsider none', async () => {
    const tag = randomBytes(3).toString('hex').toUpperCase();
    const lockDb = await superDb();
    await lockDb.query('SELECT pg_advisory_lock(770601)'); // one file at a time may flip multi_project.config
    const prev = await db.query(`SELECT value FROM settings WHERE key = 'multi_project.config'`);
    const cleanup: { records: string[]; sites: string[]; projects: string[] } = { records: [], sites: [], projects: [] };
    try {
      const member = (await makeUser(db)).id;
      const outsider = (await makeUser(db)).id;
      await addAssignment(db, member, { grants: [['sites', 'view']] });
      await addAssignment(db, outsider, { grants: [['sites', 'view']] });
      const mkProject = async (code: string) =>
        (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, $2) RETURNING id`, [code, code])).rows[0]
          .id as string;
      const projectA = await mkProject(`ZIA${tag}`);
      const projectB = await mkProject(`ZIB${tag}`);
      cleanup.projects = [projectA, projectB];
      await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)`, [projectA, member]);
      const mkSite = async (code: string, project: string) =>
        (
          await db.query(
            `INSERT INTO sites (site_code, name, region_id, workflow_version_id, project_id, updated_at)
             SELECT $1, $1, 1, id, $2, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
            [`ZZ-PMO-${tag}-${code}`, project],
          )
        ).rows[0].id as string;
      const siteA = await mkSite('A', projectA);
      const siteB = await mkSite('B', projectB);
      cleanup.sites = [siteA, siteB];
      for (const site of [siteA, siteB]) {
        for (const key of ['issues', 'quality']) {
          const rec = (
            await db.query(
              `INSERT INTO register_records (entity_id, register_key, site_id, region_id, state, data)
               VALUES (gen_random_uuid(), $1, $2, 1, 'entry', '{}'::jsonb) RETURNING id`,
              [key, site],
            )
          ).rows[0].id as string;
          cleanup.records.push(rec);
        }
      }
      await db.query(
        `INSERT INTO settings (key, value, description, updated_at)
         VALUES ('multi_project.config', '{"enabled":true,"isolation":true}'::jsonb, 'test', now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      );
      const seenAs = async (userId: string, ids: string[]) => {
        await db.query('BEGIN');
        try {
          await beginAs(db, userId);
          await db.query('SET LOCAL ROLE sham_app');
          const r = await db.query(
            `SELECT register_key, site_id FROM register_records WHERE id = ANY($1::uuid[]) ORDER BY register_key`,
            [ids],
          );
          return r.rows as { register_key: string; site_id: string }[];
        } finally {
          await db.query('ROLLBACK');
        }
      };
      const memberSeen = await seenAs(member, cleanup.records);
      expect(memberSeen.map((r) => r.register_key)).toEqual(['issues', 'quality']);
      expect(memberSeen.every((r) => r.site_id === siteA)).toBe(true);
      expect(await seenAs(outsider, cleanup.records)).toEqual([]);
      // Direct-id access to the other project's records is refused the same way (no leak by id or count).
      const otherIds = cleanup.records.slice(2);
      expect(await seenAs(member, otherIds)).toEqual([]);
    } finally {
      if (prev.rowCount === 1)
        await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'multi_project.config'`, [
          JSON.stringify(prev.rows[0].value),
        ]);
      else await db.query(`DELETE FROM settings WHERE key = 'multi_project.config'`);
      await db.query(`DELETE FROM register_records WHERE id = ANY($1::uuid[])`, [cleanup.records]);
      await db.query(`DELETE FROM sites WHERE id = ANY($1::uuid[])`, [cleanup.sites]);
      await db.query(`DELETE FROM project_members WHERE project_id = ANY($1::uuid[])`, [cleanup.projects]);
      await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [cleanup.projects]);
      await lockDb.query('SELECT pg_advisory_unlock(770601)');
      await lockDb.end();
    }
  });
});
