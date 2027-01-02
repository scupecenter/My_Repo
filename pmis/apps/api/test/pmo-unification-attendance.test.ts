import type { NestExpressApplication } from '@nestjs/platform-express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { adminApi, grantProfile, loggedIn, makeUser, startApp, superDb } from './helpers';

/** Migration 9490 (Master decision 397, item 23): attendance and timesheets is one central PMO
 * register, two perspectives, all-or-none mandatory project/plan/request/responsible/due linkage,
 * restrictive project-isolation RLS, no second register and no per-project copy. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770124)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770124)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const DAY = '2025-02-03';

async function fixture() {
  const tag = Math.random().toString(36).slice(2, 10);
  const seed = await db.query('SELECT region_id, workflow_version_id FROM sites LIMIT 1');
  const taskDef = await db.query('SELECT id FROM task_definitions LIMIT 1');
  const mkProject = async (suffix: string) => (await db.query(
    'INSERT INTO projects (code, name_en, updated_at) VALUES ($1, $2, now()) RETURNING id',
    [`ATT9490-${tag}-${suffix}`, `Attendance register ${suffix} ${tag}`],
  )).rows[0].id as string;
  const projectA = await mkProject('A');
  const projectB = await mkProject('B');
  const mkSiteTask = async (project: string, suffix: string) => {
    const site = (await db.query(
      'INSERT INTO sites (site_code, name, region_id, project_id, workflow_version_id, updated_at) VALUES ($1, $2, $3, $4, $5, now()) RETURNING id',
      [`ATT9490-${tag}-${suffix}`, `Attendance site ${suffix} ${tag}`, seed.rows[0].region_id, project, seed.rows[0].workflow_version_id],
    )).rows[0].id as string;
    const task = (await db.query(
      'INSERT INTO task_instances (site_id, region_id, task_def_id, planned_start, planned_date, updated_at) VALUES ($1, $2, $3, $4, $4, now()) RETURNING id',
      [site, seed.rows[0].region_id, taskDef.rows[0].id, DAY],
    )).rows[0].id as string;
    return { site, task };
  };
  const a = await mkSiteTask(projectA, 'A');
  const b = await mkSiteTask(projectB, 'B');
  const personA = await makeUser(db, { name: `Register Alpha ${tag}` });
  const personB = await makeUser(db, { name: `Register Beta ${tag}` });
  const mkEntry = async (user: string, site: string, task: string) => (await db.query(
    `INSERT INTO attendance_entries (user_id, site_id, task_id, local_date, in_at, in_lat, in_lon, in_accuracy_m,
       in_radius_m, in_on_site, out_at, out_lat, out_lon, out_accuracy_m, out_on_site, approval)
     VALUES ($1, $2, $3, $4, $4::date + time '08:00', 32.8872, 13.1913, 8, 50, true,
       $4::date + time '16:00', 32.8872, 13.1913, 8, true, 'approved') RETURNING id`,
    [user, site, task, DAY],
  )).rows[0].id as string;
  const entryA = await mkEntry(personA.id, a.site, a.task);
  const entryB = await mkEntry(personB.id, b.site, b.task);
  const weekA = (await db.query(
    "INSERT INTO timesheet_weeks (person_id, week_start, state) VALUES ($1, $2, 'submitted') RETURNING id",
    [personA.id, DAY],
  )).rows[0].id as string;
  await db.query(
    'INSERT INTO time_entries (person_id, task_id, region_id, day, minutes) VALUES ($1, $2, $3, $4, 480)',
    [personA.id, a.task, seed.rows[0].region_id, DAY],
  );
  return { tag, projectA, projectB, a, b, personA, personB, entryA, entryB, weekA };
}

describe('PMO unification attendance and timesheets (9490)', () => {
  it('migration and mirror are byte-identical; linkage columns, CHECK and restrictive RLS exist on both tables', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db/sql/9490_pmo_unification_attendance.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '..', 'prisma/migrations/9490_pmo_unification_attendance/migration.sql'), 'utf8');
    expect(mirror).toBe(sql);
    expect(sql).not.toContain("to_regclass('public.attendance_entries') IS NOT NULL");
    for (const table of ['attendance_entries', 'timesheet_weeks']) {
      const cols = await db.query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1
           AND column_name IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_ref','due_date')`, [table]);
      expect(cols.rows).toHaveLength(5);
      const pol = await db.query(
        `SELECT permissive FROM pg_policies WHERE schemaname = 'public' AND tablename = $1 AND policyname = 'pmo_project_isolation'`, [table]);
      expect(pol.rows).toEqual([{ permissive: 'RESTRICTIVE' }]);
      const rls = await db.query(
        'SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = $1', [table]);
      expect(rls.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    }
  });

  it('two projects on the one register: project perspective, search and totals never leak the other project', async () => {
    const f = await fixture();
    const { api } = await adminApi(app, db);
    const range = `from=${DAY}&to=${DAY}`;
    const pmo = await api.call('get', `/admin/attendance/register?perspective=pmo&${range}&search=${f.tag}`);
    expect(pmo.status, JSON.stringify(pmo.body)).toBe(200);
    expect(pmo.body.items.map((i: { id: string }) => i.id)).toEqual(expect.arrayContaining([f.entryA, f.entryB]));
    expect(pmo.body.totals.entries).toBe(2);

    const projA = await api.call('get', `/admin/attendance/register?perspective=project&project_id=${f.projectA}&${range}`);
    expect(projA.status).toBe(200);
    expect(projA.body.items.map((i: { id: string }) => i.id)).toEqual([f.entryA]);
    expect(projA.body.totals).toMatchObject({ entries: 1, people: 1 });
    expect(projA.body.timesheets.totals.weeks).toBe(1);
    expect(projA.body.timesheets.items.map((i: { id: string }) => i.id)).toEqual([f.weekA]);

    // Search inside the project perspective cannot reach the other project's person.
    const leak = await api.call('get', `/admin/attendance/register?perspective=project&project_id=${f.projectA}&${range}&search=Beta`);
    expect(leak.status).toBe(200);
    expect(leak.body.items).toEqual([]);
    expect(leak.body.totals.entries).toBe(0);

    // A reader who is not a member of the project gets not-found, not the rows.
    const outsider = await makeUser(db, { name: `Register Outsider ${f.tag}` });
    await grantProfile(db, outsider.id, [['attendance', 'view']]);
    const outApi = await loggedIn(app, outsider);
    const denied = await outApi.call('get', `/admin/attendance/register?perspective=project&project_id=${f.projectA}&${range}`);
    expect(denied.status).toBe(404);
    await db.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)', [f.projectA, outsider.id]);
    const member = await outApi.call('get', `/admin/attendance/register?perspective=project&project_id=${f.projectA}&${range}`);
    expect(member.status).toBe(200);
    expect(member.body.items.map((i: { id: string }) => i.id)).toEqual([f.entryA]);

    // A week linked to project B leaves project A's perspective even though its time entries sit
    // in A: the linkage project alone owns a linked week, so B linkage never leaks into A.
    const linkWeek = await api.call('post', '/admin/attendance/linkage', {
      kind: 'timesheet', id: f.weekA, project_id: f.projectB,
      plan_item_id: f.b.task, pmo_request_ref: `REQ-${f.tag}`, responsible_id: f.personA.id, due_date: DAY,
    });
    expect(linkWeek.status).toBe(200);
    const projAAfter = await api.call('get', `/admin/attendance/register?perspective=project&project_id=${f.projectA}&${range}`);
    expect(projAAfter.body.timesheets.totals.weeks).toBe(0);
    expect(projAAfter.body.timesheets.items).toEqual([]);
    const projB = await api.call('get', `/admin/attendance/register?perspective=project&project_id=${f.projectB}&${range}`);
    expect(projB.body.timesheets.totals.weeks).toBe(1);
    expect(projB.body.items.map((i: { id: string }) => i.id)).toEqual([f.entryB]);
  });

  it('linkage is all-or-none: partial and fake refused, complete accepted and audited, direct partial write refused by CHECK', async () => {
    const f = await fixture();
    const { api } = await adminApi(app, db);
    const partial = await api.call('post', '/admin/attendance/linkage', { kind: 'attendance', id: f.entryA, project_id: f.projectA });
    expect(partial.status).toBe(422);
    const fake = await api.call('post', '/admin/attendance/linkage', {
      kind: 'attendance', id: f.entryA, project_id: '00000000-0000-4000-8000-0000000000ff',
      plan_item_id: f.a.task, pmo_request_ref: `REQ-${f.tag}`, responsible_id: f.personA.id, due_date: DAY,
    });
    expect(fake.status).toBe(422);
    const mismatched = await api.call('post', '/admin/attendance/linkage', {
      kind: 'attendance', id: f.entryA, project_id: f.projectB,
      plan_item_id: f.b.task, pmo_request_ref: `REQ-${f.tag}`, responsible_id: f.personA.id, due_date: DAY,
    });
    expect(mismatched.status).toBe(422);
    const ok = await api.call('post', '/admin/attendance/linkage', {
      kind: 'attendance', id: f.entryA, project_id: f.projectA,
      plan_item_id: f.a.task, pmo_request_ref: `REQ-${f.tag}`, responsible_id: f.personA.id, due_date: DAY,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.linkage).toMatchObject({ project_ref: f.projectA, pmo_request_ref: `REQ-${f.tag}` });
    const audit = await db.query(
      "SELECT count(*)::int AS n FROM audit_log WHERE action = 'attendance_pmo_linkage' AND entity_id = $1", [f.entryA]);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
    await expect(db.query('UPDATE attendance_entries SET plan_item_ref = NULL WHERE id = $1', [f.entryA]))
      .rejects.toMatchObject({ code: '23514' });
    const cleared = await api.call('post', '/admin/attendance/linkage', { kind: 'attendance', id: f.entryA });
    expect(cleared.status).toBe(200);
    expect(cleared.body.linkage.project_ref).toBeNull();
    // Direct partial writes bypassing the door are refused by CHECK on both tables (23514):
    // a due date alone, and a project + due date alone, are partial linkage, not all-or-none.
    await expect(db.query('UPDATE attendance_entries SET due_date = $2 WHERE id = $1', [f.entryA, DAY]))
      .rejects.toMatchObject({ code: '23514' });
    await expect(db.query('UPDATE timesheet_weeks SET project_ref = $2, due_date = $3 WHERE id = $1', [f.weekA, f.projectA, DAY]))
      .rejects.toMatchObject({ code: '23514' });
  });
});
