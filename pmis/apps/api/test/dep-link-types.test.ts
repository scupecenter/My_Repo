import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDbWfe } from './helpers';
import { Actor, actor, etag, makeSite, makeTask, plainAdmin, taskDef } from './wf-helpers';

/**
 * Migration 9528 (features-review D1, D2, D4): typed dependency links. The editor door `PUT .../tasks/:task/links/:pred` sets dep_type,
 * lag_working_days and mode of one existing link; replacing the predecessor list keeps the attributes of the links that survive. The
 * workflow engine reads the attributes: FS/SS hold the opening (plus the lag in working days), FF/SF hold the final approval, a planning
 * link never holds. Runs in the workflow-editor database (TEST_DATABASE_URL_WFE), like workflow-editor.test.ts.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let noStep: Actor;
let plain: Actor;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_WFE as string });
  db = await superDbWfe();
  const draftWf = `(SELECT id FROM workflow_definitions WHERE status = 'draft')`;
  const draftTd = `(SELECT id FROM task_definitions WHERE workflow_id IN ${draftWf})`;
  await db.query(`DELETE FROM scenario_task_rules WHERE workflow_id IN ${draftWf}`);
  await db.query(`DELETE FROM matrix_cells WHERE task_def_id IN ${draftTd} OR stage_id IN (SELECT id FROM stage_definitions WHERE workflow_id IN ${draftWf})`);
  await db.query(`DELETE FROM sla_rule_set_items WHERE task_def_id IN ${draftTd}`);
  await db.query(`DELETE FROM sla_rules WHERE task_def_id IN ${draftTd}`);
  await db.query(`DELETE FROM document_type_placements WHERE task_def_id IN ${draftTd}`);
  await db.query(`DELETE FROM task_predecessors WHERE task_def_id IN ${draftTd} OR predecessor_id IN ${draftTd}`);
  await db.query(`DELETE FROM workflow_definitions WHERE status = 'draft'`);
  admin = await plainAdmin(app, db, true);
  noStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'entry' });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const REASON = 'The owner asked for typed dependency links';
const BASE = '/workflow/versions';
interface Link { code: string; dep_type: string; lag_working_days: number; mode: string }
interface Placement { task_code: string; stage_code: string; predecessors: string[]; predecessor_links: Link[] }

let draft = 0;
let tag = '';
let predA = '';   // two tasks of one stage of the draft, predA -> succA
let succA = '';
let free = '';    // a task nobody links to

const current = async (v: number): Promise<{ placements: Placement[]; version_etag: number }> => {
  const r = await admin.api.call('get', `${BASE}/${v}`);
  expect(r.status).toBe(200);
  tag = etag(r);
  return r.body as { placements: Placement[]; version_etag: number };
};
const linksOf = async (v: number, task: string): Promise<Link[]> => {
  const b = await current(v);
  return b.placements.find((p) => p.task_code === task)!.predecessor_links;
};

describe('the link door (9528)', () => {
  it('a draft with a fresh link shows the defaults FS, lag 0, mandatory', async () => {
    const c = await admin.api.call('post', BASE, { parent_version: 1, reason: REASON });
    expect(c.status).toBe(201);
    draft = (c.body as { version: number }).version;
    const b = await current(draft);
    const stage = b.placements[0]!.stage_code;
    const codes = b.placements.filter((p) => p.stage_code === stage).map((p) => p.task_code);
    [predA, succA, free] = codes as [string, string, string];
    const put = await admin.api.call('put', `${BASE}/${draft}/tasks/${succA}/predecessors`, { predecessors: [predA], reason: REASON }, { 'If-Match': tag });
    expect(put.status).toBe(200);
    expect(await linksOf(draft, succA)).toEqual([{ code: predA, dep_type: 'FS', lag_working_days: 0, mode: 'mandatory' }]);
  });

  it('sets the attributes of the link, and the catalogue reads them back', async () => {
    const r = await admin.api.call('put', `${BASE}/${draft}/tasks/${succA}/links/${predA}`, { dep_type: 'SS', lag_working_days: 2, mode: 'mandatory', reason: REASON }, { 'If-Match': tag });
    expect(r.status).toBe(200);
    expect(await linksOf(draft, succA)).toEqual([{ code: predA, dep_type: 'SS', lag_working_days: 2, mode: 'mandatory' }]);
    const cat = await admin.api.call('get', `/settings/task-definitions?workflow_version=${draft}`);
    expect(cat.status).toBe(200);
    const row = (cat.body.items as { code: string; predecessor_links: Link[] }[]).find((t) => t.code === succA);
    expect(row?.predecessor_links).toEqual([{ code: predA, dep_type: 'SS', lag_working_days: 2, mode: 'mandatory' }]);
    const audit = await db.query(`SELECT action, after FROM audit_log WHERE action = 'workflow_link_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.after).toMatchObject({ dep_type: 'SS', lag_working_days: 2, mode: 'mandatory' });
  });

  it('keeps the attributes when the predecessor list is rewritten and the link survives', async () => {
    const put = await admin.api.call('put', `${BASE}/${draft}/tasks/${succA}/predecessors`, { predecessors: [predA, free], reason: REASON }, { 'If-Match': tag });
    expect(put.status).toBe(200);
    expect(await linksOf(draft, succA)).toEqual(
      [
        { code: predA, dep_type: 'SS', lag_working_days: 2, mode: 'mandatory' },
        { code: free, dep_type: 'FS', lag_working_days: 0, mode: 'mandatory' },
      ].sort((a, b) => a.code.localeCompare(b.code)),
    );
    const back = await admin.api.call('put', `${BASE}/${draft}/tasks/${succA}/predecessors`, { predecessors: [predA], reason: REASON }, { 'If-Match': etag(await admin.api.call('get', `${BASE}/${draft}`)) });
    expect(back.status).toBe(200);
    expect(await linksOf(draft, succA)).toEqual([{ code: predA, dep_type: 'SS', lag_working_days: 2, mode: 'mandatory' }]);
  });

  it('refuses a bad type, lag or mode, a link that is not there and a change that changes nothing', async () => {
    const url = `${BASE}/${draft}/tasks/${succA}/links/${predA}`;
    const bad = (b: Record<string, unknown>) => admin.api.call('put', url, { dep_type: 'SS', lag_working_days: 2, mode: 'mandatory', ...b, reason: REASON }, { 'If-Match': tag });
    expect((await bad({ dep_type: 'XX' })).status).toBe(422);
    expect((await bad({ lag_working_days: -1 })).status).toBe(422);
    expect((await bad({ lag_working_days: 3651 })).status).toBe(422);
    expect((await bad({ mode: 'loose' })).status).toBe(422);
    const notLinked = await admin.api.call('put', `${BASE}/${draft}/tasks/${succA}/links/${free}`, { dep_type: 'FS', lag_working_days: 0, mode: 'mandatory', reason: REASON }, { 'If-Match': tag });
    expect(notLinked.status).toBe(422);
    expect(notLinked.body.errors?.[0]).toMatchObject({ path: '/predecessor', code: 'not_linked' });
    const same = await bad({});
    expect(same.status).toBe(409);
  });

  it('refuses a non-admin (403), a missing If-Match (428) and a missing step-up (401)', async () => {
    const url = `${BASE}/${draft}/tasks/${succA}/links/${predA}`;
    const body = { dep_type: 'FF', lag_working_days: 0, mode: 'mandatory', reason: REASON };
    expect((await plain.api.call('put', url, body, { 'If-Match': tag })).status).toBe(403);
    expect((await admin.api.call('put', url, body)).status).toBe(428);
    expect((await noStep.api.call('put', url, body, { 'If-Match': tag })).status).toBe(401);
  });
});

describe('the engine reads the attributes (9528)', () => {
  let siteId = '';
  let pId = '';
  let sId = '';
  let pDef = '';
  let sDef = '';

  beforeAll(async () => {
    const site = await makeSite(db, 5, { prefix: 'DLT' });
    siteId = site.id;
    const defs = await db.query(
      `SELECT td.code FROM task_definitions td JOIN stage_definitions st ON st.id = td.stage_id JOIN workflow_definitions w ON w.id = td.workflow_id
       WHERE w.version = 1 AND td.is_active AND NOT td.is_milestone_task ORDER BY st.seq, td.sort_order LIMIT 2`,
    );
    const [pa, sa] = defs.rows.map((r: { code: string }) => r.code) as [string, string];
    pDef = await taskDef(db, pa).then((d) => d.id);
    sDef = await taskDef(db, sa).then((d) => d.id);
    pId = await makeTask(db, site, pa, 'open', { levels: 1 });
    sId = await makeTask(db, site, sa, 'locked', { levels: 1 });
  });

  const link = async (type: string, lag: number, mode = 'mandatory') => {
    await db.query(`DELETE FROM task_predecessors WHERE task_def_id = $1`, [sDef]);
    await db.query(`INSERT INTO task_predecessors (task_def_id, predecessor_id, dep_type, lag_working_days, mode) VALUES ($1, $2, $3, $4, $5)`, [sDef, pDef, type, lag, mode]);
  };
  const openOk = async () => (await db.query(`SELECT wf_dep_open_ok($1, tp.dep_type, tp.lag_working_days) AS ok FROM task_predecessors tp WHERE tp.task_def_id = $2`, [pId, sDef])).rows[0].ok as boolean;
  const finishOk = async () => (await db.query(`SELECT wf_dep_finish_ok($1, tp.dep_type, tp.lag_working_days) AS ok FROM task_predecessors tp WHERE tp.task_def_id = $2`, [pId, sDef])).rows[0].ok as boolean;
  const stateOf = async (id: string) => (await db.query(`SELECT state::text AS s FROM task_instances WHERE id = $1`, [id])).rows[0].s as string;

  it('FS: the successor waits until the predecessor is done; the lag holds it further', async () => {
    await link('FS', 0);
    expect(await openOk()).toBe(false);
    expect((await db.query(`SELECT wf_unlock_successors($1) AS ids`, [pId])).rows[0].ids).toEqual([]);
    expect(await stateOf(sId)).toBe('locked');
    await db.query(`UPDATE task_instances SET state = 'approved', approved_date = current_date WHERE id = $1`, [pId]);
    expect(await openOk()).toBe(true);
    await link('FS', 5);
    expect(await openOk()).toBe(false);   // 5 working days from today have not passed
    await link('FS', 1);
    await db.query(`UPDATE task_instances SET approved_date = current_date - 10 WHERE id = $1`, [pId]);
    expect(await openOk()).toBe(true);    // one working day long past
  });

  it('SS: the start of the predecessor opens the successor at once', async () => {
    await db.query(`UPDATE task_instances SET state = 'entry', actual_start = current_date, approved_date = NULL WHERE id = $1`, [pId]);
    await link('SS', 0);
    expect(await openOk()).toBe(true);
    const ids = (await db.query(`SELECT wf_unlock_successors($1) AS ids`, [pId])).rows[0].ids as string[];
    expect(ids).toContain(sId);
    expect(await stateOf(sId)).toBe('open');
    await db.query(`UPDATE task_instances SET state = 'locked', current_level = 0, lock_reason = NULL, level_opened_at = NULL WHERE id = $1`, [sId]);
    await db.query(`UPDATE task_instances SET actual_start = NULL, path_frozen_at = NULL WHERE id = $1`, [pId]);
    expect(await openOk()).toBe(false);
  });

  it('FF: the finish gate holds the final approval until the predecessor is done', async () => {
    await link('FF', 0);
    expect(await finishOk()).toBe(false);
    await db.query(`UPDATE task_instances SET state = 'approved', approved_date = current_date WHERE id = $1`, [pId]);
    expect(await finishOk()).toBe(true);
  });

  it('a planning link never holds anything', async () => {
    await db.query(`UPDATE task_instances SET state = 'entry', actual_start = NULL, approved_date = NULL WHERE id = $1`, [pId]);
    await link('FS', 0, 'planning');
    await db.query(`UPDATE task_instances SET state = 'locked', current_level = 0, lock_reason = NULL, level_opened_at = NULL WHERE id = $1`, [sId]);
    const ids = (await db.query(`SELECT wf_unlock_successors($1) AS ids`, [pId])).rows[0].ids as string[];
    expect(ids).toContain(sId);
    expect(await stateOf(sId)).toBe('open');
  });

  it('the task reads run under the app role: the lock reason and blockedBy name the waiting predecessor', async () => {
    // the API reads wf_dep_open_ok as the app role (task-view lockReasons, insights blockedBy), so it is granted to pmis_app
    await db.query(`UPDATE task_instances SET state = 'entry', approved_date = NULL, actual_start = NULL, path_frozen_at = NULL WHERE id = $1`, [pId]);
    await link('FS', 0);
    await db.query(`UPDATE task_instances SET state = 'locked', current_level = 0, lock_reason = NULL, level_opened_at = NULL WHERE id = $1`, [sId]);
    const d = await plain.api.call('get', `/tasks/${sId}`);
    expect(d.status).toBe(200);
    expect((d.body.lock_reasons ?? []).some((r: { kind: string }) => r.kind === 'predecessor_not_approved')).toBe(true);
    const b = await plain.api.call('get', `/insights/tasks/${sId}/blocked-by`);
    expect(b.status).toBe(200);
    expect(b.body.blocked).toBe(true);
    expect(b.body.items.some((r: { kind: string }) => r.kind === 'predecessor_not_approved')).toBe(true);
  });

  it('the lag tick runs only as the named job', async () => {
    await expect(db.query(`SELECT wf_dep_lag_tick()`)).rejects.toThrow(/workflow_dependency_lag/);
    await link('FS', 0);
    await db.query(`UPDATE task_instances SET state = 'approved', approved_date = current_date WHERE id = $1`, [pId]);
    await db.query(`UPDATE task_instances SET state = 'locked', current_level = 0, lock_reason = NULL, level_opened_at = NULL WHERE id = $1`, [sId]);
    await db.query('BEGIN');
    await beginAs(db, null, { via: 'job', jobName: 'workflow_dependency_lag' });
    const n = (await db.query(`SELECT wf_dep_lag_tick() AS n`)).rows[0].n as number;
    await db.query('COMMIT');
    expect(n).toBeGreaterThanOrEqual(1);
    expect(await stateOf(sId)).toBe('open');
  });

  it('SLA start event READY is valid and resolves to the day the task opened', async () => {
    const wf = await db.query(`SELECT id FROM workflow_definitions WHERE version = 1`);
    expect((await db.query(`SELECT sla_start_ref_valid('READY', $1) AS ok`, [wf.rows[0].id])).rows[0].ok).toBe(true);
    await db.query(`UPDATE task_instances SET state = 'locked', current_level = 0, lock_reason = NULL, level_opened_at = NULL WHERE id = $1`, [sId]);
    expect((await db.query(`SELECT sla_resolve_start($1, 'READY') AS d`, [sId])).rows[0].d).toBeNull();
    await db.query(`UPDATE task_instances SET state = 'open', current_level = 1, level_opened_at = now() WHERE id = $1`, [sId]);
    const d = (await db.query(`SELECT sla_resolve_start($1, 'READY') AS d`, [sId])).rows[0].d;
    expect(d).not.toBeNull();
  });
});
