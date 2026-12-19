import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/** Migration 12621 (Master decision 397): manual items and reconciliation is one central PMO register, two perspectives,
 * mandatory project/plan/request/responsible/due linkage on the screen's own table
 * master_reconciliation_runs (never a parallel pmo_reconciliation_runs), written, read and
 * filtered through the API, with no leakage between two projects. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770121)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770121)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const LINK_A = { project_ref: 'PRJ-12621-A', plan_item_ref: 'PLAN-A-1', pmo_request_ref: 'REQ-A-1', responsible_ref: 'RESP-A-1', due_date: '2027-02-01' };
const LINK_B = { project_ref: 'PRJ-12621-B', plan_item_ref: 'PLAN-B-1', pmo_request_ref: 'REQ-B-1', responsible_ref: 'RESP-B-1', due_date: '2027-03-01' };

async function seedRun(createdBy: string, sha: string): Promise<string> {
  const r = await db.query<{ id: string }>(
    `INSERT INTO master_reconciliation_runs (file_name, file_sha256, file_size, status, structure, summary, created_by)
     VALUES ('PMIS_Site_Master.xlsx', $1, 1, 'previewed', '{}'::jsonb, '{}'::jsonb, $2) RETURNING id::text AS id`,
    [sha, createdBy],
  );
  return r.rows[0]!.id;
}

describe('PMO unification manual items and reconciliation (12621)', () => {
  it('carries the mandatory linkage columns on the one central table(s), not a parallel register', async () => {
    const present = await db.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('ps_manual_values','ps_manual_plans','master_reconciliation_runs','pmo_reconciliation_runs')`,
    );
    expect(present.rows.map((r) => r.table_name).sort()).toEqual(
      ['master_reconciliation_runs', 'ps_manual_plans', 'ps_manual_values'],
    );
    for (const row of present.rows) {
      const c = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
           AND column_name IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_ref','due_date')`,
        [row.table_name],
      );
      expect(c.rows).toHaveLength(5);
    }
  });

  it('writes, reads and filters the linkage per project with no leakage, and refuses apply without it', async () => {
    const admin = await plainAdmin(app, db);
    const runA = await seedRun(admin.user.id, 'a'.repeat(64));
    const runB = await seedRun(admin.user.id, 'b'.repeat(64));
    const legacy = await seedRun(admin.user.id, 'c'.repeat(64));

    // write: all five fields together, through the API door
    const patchedA = await admin.api.call('patch', `/master-import/runs/${runA}/linkage`, LINK_A);
    expect(patchedA.status).toBe(200);
    expect(patchedA.body).toMatchObject(LINK_A);
    const patchedB = await admin.api.call('patch', `/master-import/runs/${runB}/linkage`, LINK_B);
    expect(patchedB.status).toBe(200);
    expect(patchedB.body).toMatchObject(LINK_B);

    // mandatory: a partial linkage is refused and writes nothing
    const partial = await admin.api.call('patch', `/master-import/runs/${legacy}/linkage`, { project_ref: 'PRJ-12621-C' });
    expect(partial.status).toBe(422);
    const legacyRead = await admin.api.call('get', `/master-import/runs/${legacy}`);
    expect(legacyRead.body.project_ref).toBeNull();

    // read: each run carries its own linkage
    expect((await admin.api.call('get', `/master-import/runs/${runA}`)).body).toMatchObject(LINK_A);
    expect((await admin.api.call('get', `/master-import/runs/${runB}`)).body).toMatchObject(LINK_B);

    // filter: the project perspective sees only its own runs, never the other project's
    const listA = await admin.api.call('get', `/master-import/runs?project_ref=${LINK_A.project_ref}`);
    expect(listA.body.items.map((x: { id: string }) => x.id)).toEqual([runA]);
    const listB = await admin.api.call('get', `/master-import/runs?project_ref=${LINK_B.project_ref}&due_date=${LINK_B.due_date}`);
    expect(listB.body.items.map((x: { id: string }) => x.id)).toEqual([runB]);
    const cross = await admin.api.call('get', `/master-import/runs?project_ref=${LINK_A.project_ref}&pmo_request_ref=${LINK_B.pmo_request_ref}`);
    expect(cross.body.items).toEqual([]);

    // mandatory at apply: the unlinked legacy run cannot be applied
    const apply = await admin.api.call('post', `/master-import/runs/${legacy}/apply`,
      { mode: 'draft', reason: 'Linkage gate check' }, { 'If-Match': `"${legacyRead.body.version}"` });
    expect(apply.status).toBe(422);
    expect(JSON.stringify(apply.body)).toContain('pmo_linkage_required');
  });

  it('manual value and plan carry the linkage per project, filter without leakage, and refuse writes without it', async () => {
    const admin = await plainAdmin(app, db);
    const list = await admin.api.call('get', '/project-status/manual-items');
    expect(list.status).toBe(200);
    const items = (list.body.items as { item_code: string; weight: number }[]).filter((i) => i.weight > 0);
    expect(items.length).toBeGreaterThanOrEqual(2);
    const [itemA, itemB] = [items[0]!.item_code, items[1]!.item_code];
    const today = list.body.as_of as string;

    // mandatory: a value or plan without the full linkage is refused before any write
    const noLinkValue = await admin.api.call('post', `/project-status/manual-items/${itemA}/values`,
      { value_pct: 10, effective_date: today, reason: 'Linkage gate check', source: 'PMO' });
    expect(noLinkValue.status).toBe(422);
    const noLinkPlan = await admin.api.call('post', `/project-status/manual-items/${itemA}/plan`,
      { target_date: '2027-06-01', reason: 'Linkage gate check', source: 'PMO' });
    expect(noLinkPlan.status).toBe(422);

    // write: value + plan for project A on one item, project B on another
    const valA = await admin.api.call('post', `/project-status/manual-items/${itemA}/values`,
      { ...LINK_A, value_pct: 41, effective_date: today, reason: 'Project A value', source: 'PMO' });
    expect(valA.status).toBe(201);
    expect(valA.body).toMatchObject(LINK_A);
    const planA = await admin.api.call('post', `/project-status/manual-items/${itemA}/plan`,
      { ...LINK_A, target_date: '2027-06-01', reason: 'Project A plan', source: 'PMO' });
    expect(planA.status).toBe(201);
    expect(planA.body).toMatchObject(LINK_A);
    const valB = await admin.api.call('post', `/project-status/manual-items/${itemB}/values`,
      { ...LINK_B, value_pct: 42, effective_date: today, reason: 'Project B value', source: 'PMO' });
    expect(valB.status).toBe(201);
    const planB = await admin.api.call('post', `/project-status/manual-items/${itemB}/plan`,
      { ...LINK_B, target_date: '2027-07-01', reason: 'Project B plan', source: 'PMO' });
    expect(planB.status).toBe(201);

    // read + filter: the project A perspective carries only A linkage rows, never B's
    const onlyA = await admin.api.call('get', `/project-status/manual-items?project_ref=${LINK_A.project_ref}`);
    expect(onlyA.status).toBe(200);
    const rowsA = onlyA.body.items as { item_code: string; current: Record<string, unknown> | null;
      history: Record<string, unknown>[]; plan: Record<string, unknown> | null }[];
    expect(rowsA.map((i) => i.item_code)).toContain(itemA);
    expect(rowsA.map((i) => i.item_code)).not.toContain(itemB);
    expect(JSON.stringify(rowsA)).not.toContain(LINK_B.project_ref);
    const rowA = rowsA.find((i) => i.item_code === itemA)!;
    expect(rowA.current).toMatchObject(LINK_A);
    expect(rowA.plan).toMatchObject(LINK_A);
    expect(rowA.history.length).toBeGreaterThan(0);
    for (const h of rowA.history) expect(h).toMatchObject(LINK_A);

    // a cross-project combination matches no single record
    const cross = await admin.api.call('get',
      `/project-status/manual-items?project_ref=${LINK_A.project_ref}&pmo_request_ref=${LINK_B.pmo_request_ref}`);
    expect((cross.body.items as unknown[]).length).toBe(0);
  });
});
