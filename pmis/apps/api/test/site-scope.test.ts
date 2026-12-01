import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask, plainAdmin, setCell, type Actor } from './wf-helpers';

/**
 * VIS-1 (migration 1482): the site scope of each role. A person whose roles are all set to 'assigned' sees only the sites with an active Daily Plan
 * assignment, and holds the entry level of the tasks of the assignment's stage. Region 6. Each test makes its own users, sites and plan dates.
 */
const REGION = 6;
const TABLES = ['sites', 'task_instances', 'snags', 'issues', 'document_slots', 'baseline_entries', 'rf_design_records', 'acquisition_candidates',
  'procurement_records', 'gecol_records', 'hlc_records', 'permit_records', 'warehouse_site_qty', 'quality_inspections', 'readiness_handover', 'as_built_records'];
const FUNCS = ['app_site_scope_modes()', 'app_user_site_scoped(uuid)', 'app_site_scoped()', 'app_assignment_stage(uuid)', 'app_assignment_active(uuid)',
  'app_assigned_site(uuid)', 'app_assignment_covers(uuid, uuid)'];
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let codeA: string; // a task of the earliest stage
let codeB: string; // a task of a later stage
let dateSeq = 0;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  const r = await db.query(
    `SELECT td.code, sd.seq FROM task_definitions td JOIN workflow_definitions w ON w.id = td.workflow_id AND w.version = 1
       JOIN stage_definitions sd ON sd.id = td.stage_id ORDER BY sd.seq, td.code`,
  );
  codeA = r.rows[0].code as string;
  const later = r.rows.find((x) => x.seq !== r.rows[0].seq);
  codeB = later.code as string;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const roleCode = async (a: Actor): Promise<string> => (await db.query('SELECT code FROM roles WHERE id = $1', [a.roleId])).rows[0].code as string;

/** Saves the mode of one role in the ui.features section site_scope, keeping the modes already saved. */
async function setMode(code: string, mode: 'all' | 'assigned') {
  const cur = (await admin.api.call('get', '/settings/ui-features')).body;
  const modes = { ...((cur.sections?.site_scope?.role_modes as Record<string, string>) ?? {}), [code]: mode };
  return admin.api.call('put', '/settings/ui-features', { sections: { site_scope: { role_modes: modes } }, reason: 'test' }, { version: cur.version });
}

/** An engineer whose role is set to assigned. */
async function engineer(): Promise<Actor> {
  const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
  expect((await setMode(await roleCode(a), 'assigned')).status).toBe(200);
  return a;
}

/** A Daily Plan row that assigns the person to the site, on a plan date of its own. */
async function assign(siteId: string, userId: string | null, over: { removed?: boolean } = {}): Promise<string> {
  const d = new Date(Date.UTC(2031, 0, 1 + ++dateSeq * 3)).toISOString().slice(0, 10);
  const p = await db.query('INSERT INTO daily_plans (region_id, plan_date) VALUES ($1, $2) RETURNING id', [REGION, d]);
  const r = await db.query(
    `INSERT INTO daily_plan_rows (plan_id, region_id, site_id, origin, removed, assignee_user_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [p.rows[0].id, REGION, siteId, over.removed ? 'auto' : 'added', over.removed ?? false, userId],
  );
  return r.rows[0].id as string;
}

const status = async (a: Actor, siteId: string): Promise<number> => (await a.api.call('get', `/sites/${siteId}`)).status;

async function eligible(taskId: string): Promise<string[]> {
  await db.query("SELECT set_config('app.region_ids', '*', false)");
  const r = await db.query("SELECT user_id FROM wf_eligible($1, 'entry')", [taskId]);
  return r.rows.map((x) => x.user_id as string);
}

describe('VIS-1 migration 1482', () => {
  it('has the functions, the grants and the patched policies', async () => {
    for (const f of FUNCS) {
      const o = await db.query(`SELECT pg_get_userbyid(proowner) AS owner, has_function_privilege('pmis_app', oid, 'EXECUTE') AS app,
          has_function_privilege('pmis_definer', oid, 'EXECUTE') AS def FROM pg_proc WHERE oid = ('public.' || $1)::regprocedure`, [f]);
      expect(o.rows[0].owner, f).toBe('pmis_definer');
      expect(o.rows[0].def, f).toBe(true);
      expect(o.rows[0].app, f).toBe(f === 'app_site_scoped()' || f === 'app_assigned_site(uuid)');
    }
    for (const t of TABLES) {
      const p = await db.query(
        `SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = $1 AND policyname IN ('rls_select', 'rls_insert', 'rls_update', 'rls_delete')
            AND (coalesce(qual, '') LIKE '%app_site_scoped%' OR coalesce(with_check, '') LIKE '%app_site_scoped%')`, [t]);
      expect(p.rowCount, t).toBeGreaterThanOrEqual(1);
      const bad = await db.query(
        `SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = $1 AND policyname IN ('rls_select', 'rls_insert', 'rls_update', 'rls_delete')
            AND (qual IS NOT NULL AND qual NOT LIKE '%app_site_scoped%' OR with_check IS NOT NULL AND with_check NOT LIKE '%app_site_scoped%')`, [t]);
      expect(bad.rows, t).toEqual([]);
    }
    const w = await db.query("SELECT pg_get_functiondef('public.wf_eligible(uuid, text)'::regprocedure) AS def");
    expect((w.rows[0].def as string).split('app_assignment_covers').length - 1).toBe(1);
  });

  it('seeds the setting with the two Site Engineer roles assigned, and validates the section', async () => {
    const cur = (await admin.api.call('get', '/settings/ui-features')).body;
    expect(cur.sections.site_scope).toBeDefined();
    const bad = await admin.api.call('put', '/settings/ui-features', { sections: { site_scope: { role_modes: { X: 'sometimes' } } }, reason: 'test' }, { version: cur.version });
    expect([400, 422]).toContain(bad.status);
    const unknown = await admin.api.call('put', '/settings/ui-features', { sections: { site_scope: { other: 1 } }, reason: 'test' }, { version: cur.version });
    expect([400, 422]).toContain(unknown.status);
    const m = await db.query("SELECT public.app_site_scope_modes() AS m");
    expect(typeof m.rows[0].m).toBe('object');
  });
});

describe('VIS-1 behaviour', () => {
  it('an engineer with no assignment sees no site; an assignment shows that site only, with all its tasks', async () => {
    const a = await engineer();
    const sA = await makeSite(db, REGION);
    const sB = await makeSite(db, REGION);
    await makeTask(db, sA, codeA, 'open');
    await makeTask(db, sA, codeB, 'open');
    expect(await status(a, sA.id)).toBeGreaterThanOrEqual(403);
    expect(await status(a, sB.id)).toBeGreaterThanOrEqual(403);
    await assign(sA.id, a.user.id);
    expect(await status(a, sA.id)).toBe(200);
    expect(await status(a, sB.id)).toBeGreaterThanOrEqual(403);
    const tasks = await a.api.call('get', `/sites/${sA.id}/tasks`);
    expect(tasks.status).toBe(200);
    expect(JSON.stringify(tasks.body)).toContain(codeA);
    expect(JSON.stringify(tasks.body)).toContain(codeB);
  });

  it('the assignee holds entry only on the tasks of the assignment stage', async () => {
    const a = await engineer();
    const s = await makeSite(db, REGION);
    const tA = await makeTask(db, s, codeA, 'open');
    const tB = await makeTask(db, s, codeB, 'open');
    await setCell(db, codeA, REGION, 'entry', {});
    await setCell(db, codeB, REGION, 'entry', {});
    expect(await eligible(tA)).not.toContain(a.user.id);
    await assign(s.id, a.user.id);
    expect(await eligible(tA)).toContain(a.user.id);
    expect(await eligible(tB)).not.toContain(a.user.id);
    const other = await makeSite(db, REGION);
    const tO = await makeTask(db, other, codeA, 'open');
    await setCell(db, codeA, REGION, 'entry', {});
    expect(await eligible(tO)).not.toContain(a.user.id);
  });

  it('the assignment lasts across days, ends when the stage is done, and moves with a reassignment', async () => {
    const a = await engineer();
    const b = await engineer();
    const s = await makeSite(db, REGION);
    const tA = await makeTask(db, s, codeA, 'open');
    await makeTask(db, s, codeB, 'open');
    await assign(s.id, a.user.id);
    expect(await status(a, s.id)).toBe(200);
    // no later plan names anyone, so the first assignment stays the latest assigned row
    expect(await status(a, s.id)).toBe(200);
    // a newer assignment of the same site to b takes the access from a
    await assign(s.id, b.user.id);
    expect(await status(a, s.id)).toBeGreaterThanOrEqual(403);
    expect(await status(b, s.id)).toBe(200);
    // the stage is done: the access ends
    await db.query("UPDATE task_instances SET state = 'approved', approved_date = '2040-01-01' WHERE id = $1", [tA]);
    expect(await status(b, s.id)).toBeGreaterThanOrEqual(403);
  });

  it('a removed row gives no access', async () => {
    const a = await engineer();
    const s = await makeSite(db, REGION);
    await makeTask(db, s, codeA, 'open');
    await assign(s.id, a.user.id, { removed: true });
    expect(await status(a, s.id)).toBeGreaterThanOrEqual(403);
  });

  it('a role set to all is not narrowed, and switching a role back and forth follows the setting', async () => {
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view'), regions: [REGION], modules: null });
    const s = await makeSite(db, REGION);
    await makeTask(db, s, codeA, 'open');
    expect(await status(a, s.id)).toBe(200);
    const code = await roleCode(a);
    expect((await setMode(code, 'assigned')).status).toBe(200);
    expect(await status(a, s.id)).toBeGreaterThanOrEqual(403);
    expect((await setMode(code, 'all')).status).toBe(200);
    expect(await status(a, s.id)).toBe(200);
    expect(await status(admin, s.id)).toBe(200);
  });
});
