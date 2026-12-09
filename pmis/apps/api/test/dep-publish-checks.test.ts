import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDbWfe } from './helpers';
import { Actor, actor, etag, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * Migration 9531 (features-review D5, D7, ق7, ق10, ق13): publish quality checks in wfe_validation (orphan and lag warnings;
 * reversed milestone-order and milestone-task predecessor refusals, the latter grandfathered against the parent version),
 * the `dependency_change` tag of admin_workflow_migration_plan, and the read-only driving task of a milestone task on
 * workflow version 2+. Runs in the workflow-editor database (TEST_DATABASE_URL_WFE), like dep-link-types.test.ts.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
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
  plain = await actor(app, db, { level: 'entry' });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const REASON = 'The owner asked for publish quality checks';
const BASE = '/workflow/versions';
const hdr = (t: string): Record<string, string> => ({ 'If-Match': t });
interface Validation { valid: boolean; problems: string[]; warnings: string[] }

let draft = 0;

const current = async (v: number): Promise<{ validation: Validation; tag: string }> => {
  const r = await admin.api.call('get', `${BASE}/${v}`);
  expect(r.status).toBe(200);
  return { validation: (r.body as { validation: Validation }).validation, tag: etag(r) };
};
const setPreds = async (v: number, task: string, preds: string[]) => {
  const tag = etag(await admin.api.call('get', `${BASE}/${v}`));
  const r = await admin.api.call('put', `${BASE}/${v}/tasks/${task}/predecessors`, { predecessors: preds, reason: REASON }, hdr(tag));
  expect(r.status).toBe(200);
};

describe('the publish checks (9531)', () => {
  it('a draft copied from v1 keeps its grandfathered milestone-task links publishable (owner decision 2026-12-09)', async () => {
    const c = await admin.api.call('post', BASE, { parent_version: 1, reason: REASON });
    expect(c.status).toBe(201);
    draft = (c.body as { version: number }).version;
    const v = await current(draft);
    // the published v1 carries nine milestone-task predecessor links (B1<-MS1, B13<-MS3, ...); none is a problem in the copy
    expect(v.validation.problems.filter((p) => p.includes('milestone'))).toEqual([]);
    expect(v.validation.valid).toBe(true);
  });

  it('a NEW link whose predecessor is a milestone task is refused, and disappears when the link is removed', async () => {
    await setPreds(draft, 'B8', ['B7', 'MS2']);
    let v = await current(draft);
    expect(v.validation.problems.some((p) => p.includes('B8') && p.includes('MS2') && p.includes('milestone'))).toBe(true);
    expect(v.validation.valid).toBe(false);
    await setPreds(draft, 'B8', ['B7']);
    v = await current(draft);
    expect(v.validation.valid).toBe(true);
  });

  it('a link against the milestone order is refused', async () => {
    await setPreds(draft, 'A1', ['B1']);   // B1 sits in a later milestone
    const v = await current(draft);
    expect(v.validation.problems.some((p) => p.includes('A1') && p.includes('B1') && p.includes('milestone order'))).toBe(true);
    expect(v.validation.valid).toBe(false);
    await setPreds(draft, 'A1', []);
    expect((await current(draft)).validation.valid).toBe(true);
  });

  it('warns about a lag above 60 working days and about an orphan task, without refusing the publish', async () => {
    let v = await current(draft);
    const stage = 'MS10';
    const mk = await admin.api.call('post', `${BASE}/${draft}/tasks`, { stage_code: stage, code: 'ORPH1', name_en: 'Orphan probe', reason: REASON }, hdr(v.tag));
    expect(mk.status).toBe(201);
    v = await current(draft);
    const lag = await admin.api.call('put', `${BASE}/${draft}/tasks/B2/links/B1`, { dep_type: 'FS', lag_working_days: 90, mode: 'mandatory', reason: REASON }, hdr(v.tag));
    expect(lag.status).toBe(200);
    v = await current(draft);
    expect(v.validation.warnings.some((w) => w.includes('B1') && w.includes('B2') && w.includes('90') && w.includes('60'))).toBe(true);
    expect(v.validation.warnings.some((w) => w.includes('ORPH1') && w.includes('no dependency link in either direction'))).toBe(true);
    expect(v.validation.valid).toBe(true);   // warnings never block the publish
  });
});

describe('the dependency-change tag and the driving task (9531)', () => {
  let v2 = '';
  let msDef = '';
  let msTask = '';
  let predA2 = '';

  it('publishes the draft as the new current version', async () => {
    const v = await current(draft);
    expect(v.validation.valid).toBe(true);
    const r = await admin.api.call('post', `${BASE}/${draft}/publish`, { reason: REASON, confirm_text: `v${draft}` }, hdr(v.tag));
    expect(r.status).toBe(200);
    const w = await db.query(`SELECT id FROM workflow_definitions WHERE version = $1`, [draft]);
    v2 = w.rows[0].id as string;
  });

  it('marks a remapped task whose link signature changed with change = dependency_change (ق10)', async () => {
    const site = await makeSite(db, 5, { prefix: 'DPC' });   // on workflow version 1
    await makeTask(db, site, 'B2');
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id);
      const r = await db.query(`SELECT task_code, change, detail FROM admin_workflow_migration_plan(ARRAY[$1]::uuid[], $2) WHERE change = 'dependency_change'`, [site.id, v2]);
      // B2's link B1->B2 carries lag 90 in the target version, lag 0 in the site's live version 1
      expect(r.rows.some((x: { task_code: string }) => x.task_code === 'B2')).toBe(true);
      expect((r.rows.find((x: { task_code: string }) => x.task_code === 'B2') as { detail: string }).detail).toContain('B1:FS+90:mandatory');
    } finally {
      await db.query('COMMIT');
    }
  });

  it('shows the driving task of a milestone task on a version 2+ site (D7), lag included', async () => {
    const site = await makeSite(db, 5, { prefix: 'DRV' });
    await db.query(`UPDATE sites SET workflow_version_id = $1 WHERE id = $2`, [v2, site.id]);
    const def = async (code: string) => (await db.query(`SELECT id FROM task_definitions WHERE workflow_id = $1 AND code = $2`, [v2, code])).rows[0].id as string;
    msDef = await def('MS1');
    const ins = async (code: string, state: string, actual: string | null) =>
      (await db.query(
        `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, actual_date, level_opened_at, level_round, updated_at)
         VALUES ($1, $2, $3, $4::"TaskState", 1, 3, $5, now(), 1, now()) RETURNING id`,
        [site.id, 5, await def(code), state, actual],
      )).rows[0].id as string;
    predA2 = await ins('A2', 'approved', '2025-01-10');
    await ins('A3', 'approved', '2025-01-20');   // the latest linked date drives the milestone
    await ins('A4', 'entry', null);
    await ins('A5', 'na', null);
    msTask = await ins('MS1', 'open', null);
    const r = await plain.api.call('get', `/tasks/${msTask}`);
    expect(r.status).toBe(200);
    expect(r.body.is_milestone_task).toBe(true);
    expect(r.body.driving_task).toMatchObject({ task_code: 'A3', date: '2025-01-20', state: 'approved' });
  });

  it('an N/A or skipped predecessor satisfies the dependency (ق8)', async () => {
    const r = await db.query(`SELECT wf_dep_open_ok($1, 'FS', 0) AS ok`, [predA2]);
    expect(r.rows[0].ok).toBe(true);   // approved
    const na = await db.query(`SELECT t.id FROM task_instances t WHERE t.id <> $1 AND t.state IN ('na','skipped') LIMIT 1`, [predA2]);
    expect((await db.query(`SELECT wf_dep_open_ok($1, 'FS', 0) AS ok`, [na.rows[0].id])).rows[0].ok).toBe(true);
    void msDef; void msTask;
  });
});
