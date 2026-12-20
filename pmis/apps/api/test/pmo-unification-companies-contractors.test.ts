import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, startApp, superDb } from './helpers';
import { addAssignment } from './wf-helpers';

/** Migration 9705 (Master decision 397, item 11): companies and contractors is one central PMO register,
 * two perspectives, mandatory project/plan/request/responsible/due linkage, no second register, and
 * project isolation in the database while Multi Project isolation is on (9432). */
const TAG = randomBytes(3).toString('hex').toUpperCase();
const LOCK = 770601; // the same lock project-isolation.test.ts holds while it changes multi_project.config
let app: NestExpressApplication;
let db: PgClient;
let lockDb: PgClient;
let member: string;
let outsider: string;
let adminId: string;
let projectA: string;
let projectB: string;
let before: { value: unknown; had: boolean };

const writeConfig = async (v: Record<string, unknown> | null) => {
  if (v === null) {
    await db.query(`DELETE FROM settings WHERE key = 'multi_project.config'`);
    return;
  }
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at) VALUES ('multi_project.config', $1::jsonb, 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(v)],
  );
};
const withConfig = async (v: Record<string, unknown>, fn: () => Promise<void>) => {
  await writeConfig(v);
  try {
    await fn();
  } finally {
    await writeConfig(before.had ? (before.value as Record<string, unknown>) : null);
  }
};

const mkRecord = async (name: string, project: string | null, linkage = true): Promise<string> => {
  const data: Record<string, unknown> = { contractor_name: name };
  if (linkage) {
    data.project_ref = project;
    data.plan_item_ref = `PLAN-${TAG}`;
    data.pmo_request_ref = `REQ-${TAG}`;
    data.responsible_user = member;
    data.due_date = '2027-01-01';
  }
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, is_global, is_current, state, data)
     VALUES (gen_random_uuid(), 'contractors', 'company', true, true, 'entry', $1::jsonb) RETURNING id`,
    [JSON.stringify(data)],
  );
  return r.rows[0].id as string;
};

beforeAll(async () => {
  app = await startApp();
  lockDb = await superDb();
  await lockDb.query('SELECT pg_advisory_lock($1)', [LOCK]);
  db = await superDb();
  member = (await makeUser(db)).id;
  outsider = (await makeUser(db)).id;
  await addAssignment(db, member, { grants: [['sites', 'view']] });
  await addAssignment(db, outsider, { grants: [['sites', 'view']] });
  adminId = (await makeAdmin(db)).id;
  projectA = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'pmo contractors A') RETURNING id`, [`PA${TAG}`])).rows[0].id;
  projectB = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'pmo contractors B') RETURNING id`, [`PB${TAG}`])).rows[0].id;
  await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)`, [projectA, member]);
  await mkRecord(`ZZ-PMO-${TAG}-A`, projectA);
  await mkRecord(`ZZ-PMO-${TAG}-B`, projectB);
  await mkRecord(`ZZ-PMO-${TAG}-N`, null, false);
  const prev = await db.query(`SELECT value FROM settings WHERE key = 'multi_project.config'`);
  before = { value: prev.rows[0]?.value ?? null, had: prev.rowCount === 1 };
});
afterAll(async () => {
  await db.query(`DELETE FROM register_records WHERE register_key = 'contractors' AND data ->> 'contractor_name' LIKE $1`, [`ZZ-PMO-${TAG}-%`]);
  await db.query(`DELETE FROM project_members WHERE project_id = ANY($1::uuid[])`, [[projectA, projectB]]);
  await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [[projectA, projectB]]);
  await writeConfig(before.had ? (before.value as Record<string, unknown>) : null);
  await db.end();
  await lockDb.query('SELECT pg_advisory_unlock($1)', [LOCK]);
  await lockDb.end();
  await app.close();
});

const seen = async (userId: string): Promise<string[]> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, userId);
    await db.query('SET LOCAL ROLE sham_app');
    const r = await db.query(
      `SELECT data ->> 'contractor_name' AS name FROM register_records
       WHERE register_key = 'contractors' AND data ->> 'contractor_name' LIKE $1 ORDER BY 1`,
      [`ZZ-PMO-${TAG}-%`],
    );
    return r.rows.map((x) => (x.name as string).slice(-1));
  } finally {
    await db.query('ROLLBACK');
  }
};

describe('PMO unification companies-contractors (9705)', () => {
  it('marks the one contractors register PMO-owned, one register, two perspectives; no companies register', async () => {
    const d = await db.query(
      `SELECT register_key, record_types, rules->>'owner_unit' AS owner_unit,
              rules->'pmo_unification'->>'one_register' AS one_register,
              rules->'pmo_unification'->>'two_perspectives' AS two_perspectives,
              rules->'pmo_unification'->>'project_filtered_view' AS filtered
       FROM register_definitions WHERE register_key IN ('contractors', 'companies') ORDER BY register_key`,
    );
    expect(d.rows).toHaveLength(1);
    expect(d.rows[0].register_key).toBe('contractors');
    expect(d.rows[0].record_types).toContain('company');
    expect(d.rows[0].owner_unit).toBe('PMO');
    expect(d.rows[0].one_register).toBe('true');
    expect(d.rows[0].two_perspectives).toBe('true');
    expect(d.rows[0].filtered).toBe('true');
  });

  it('seeds the linkage fields with the five mandatory ones actually required', async () => {
    const f = await db.query(
      `SELECT code, required FROM register_fields
       WHERE register_key = 'contractors'
         AND code IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_user','due_date','qualification_ref','company_ref')
       ORDER BY sort_order`,
    );
    expect(f.rows).toEqual([
      { code: 'project_ref', required: true },
      { code: 'plan_item_ref', required: true },
      { code: 'pmo_request_ref', required: true },
      { code: 'responsible_user', required: true },
      { code: 'due_date', required: true },
      { code: 'qualification_ref', required: false },
      { code: 'company_ref', required: false },
    ]);
  });

  it('refuses a submit without the mandatory linkage and accepts the full linkage (reg_validate)', async () => {
    const missing = await mkRecord(`ZZ-PMO-${TAG}-M`, null, false);
    const bad = await db.query(`SELECT reg_validate($1) AS errs`, [missing]);
    const paths = (bad.rows[0].errs as { path: string; code: string }[])
      .filter((e) => e.code === 'required')
      .map((e) => e.path)
      .sort();
    expect(paths).toEqual([
      '/data/due_date',
      '/data/plan_item_ref',
      '/data/pmo_request_ref',
      '/data/project_ref',
      '/data/responsible_user',
    ]);
    const full = await db.query(
      `SELECT id FROM register_records WHERE register_key = 'contractors' AND data ->> 'contractor_name' = $1`,
      [`ZZ-PMO-${TAG}-A`],
    );
    const ok = await db.query(`SELECT reg_validate($1) AS errs`, [full.rows[0].id]);
    const required = (ok.rows[0].errs as { path: string; code: string }[]).filter((e) => e.code === 'required');
    expect(required).toEqual([]);
    // The linkage fields are applicable to a company, not refused as foreign fields:
    // required and not_applicable must never fire on the same field in one submit.
    const notApplicable = (ok.rows[0].errs as { path: string; code: string }[])
      .filter((e) => e.code === 'not_applicable');
    expect(notApplicable).toEqual([]);
    await db.query(`DELETE FROM register_records WHERE id = $1`, [missing]);
  });

  it('keeps the 9705 reg_validate_catalog wrapper closed to PUBLIC and owned by sham_definer', async () => {
    // 9705 names the pmis_definer alias; app_grants' ren_sham_sweep (9403) moves ownership of
    // post-8856 alias-named doors to sham_definer on every deployment/test setup.
    const r = await db.query(
      `SELECT pg_get_userbyid(p.proowner) AS owner,
              has_function_privilege('public', p.oid, 'EXECUTE') AS public_execute,
              has_function_privilege('sham_definer', p.oid, 'EXECUTE') AS definer_execute
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'reg_validate_catalog'`,
    );
    expect(r.rows).toEqual([{ owner: 'sham_definer', public_execute: false, definer_execute: true }]);
  });

  it('isolates by project in the database while isolation is on; central and admin views stay whole', async () => {
    await withConfig({}, async () => {
      expect(await seen(outsider)).toEqual(['A', 'B', 'N']);
    });
    await withConfig({ enabled: true, isolation: true }, async () => {
      expect(await seen(member)).toEqual(['A', 'N']);
      expect(await seen(outsider)).toEqual(['N']);
      expect(await seen(adminId)).toEqual(['A', 'B', 'N']);
    });
    const p = await db.query(
      `SELECT permissive FROM pg_policies WHERE schemaname = 'public' AND tablename = 'register_records'
        AND policyname = 'pmo_contractors_project_isolation'`,
    );
    expect(p.rows).toEqual([{ permissive: 'RESTRICTIVE' }]);
  });
});

