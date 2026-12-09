import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Worksheet } from 'exceljs';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDbTplwp } from './helpers';
import { downloadTemplate, load } from './tpl-helpers';
import { Actor, etag, plainAdmin } from './wf-helpers';

/**
 * Migration 7503: publishing a workflow version regenerates the stream/master Excel templates.
 * Before it, admin_wf_publish() only flipped status to 'published' and no trigger on workflow_definitions
 * called tpl_sync_all(), so the stream/master downloads kept the OLD workflow's tasks/sequence until an
 * unrelated change fired a sync. The suite has its own database (TEST_DATABASE_URL_TPLWP): it creates a
 * draft, changes its tasks and publishes it, which re-issues the template versions.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_TPLWP as string });
  db = await superDbTplwp();
  // 0547 seeds a draft workflow v2; this suite creates its own drafts, so it starts from none (same cleanup as workflow-editor.test.ts).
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
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const REASON = 'Template publish sync check';
const BASE = '/workflow/versions';

const versionOf = async (templateId: string): Promise<number> =>
  (await q<{ v: number }>(db, `SELECT current_version AS v FROM template_definitions WHERE template_id = $1`, [templateId]))[0]!.v;

const headersOf = (ws: Worksheet): string[] => {
  const out: string[] = [];
  for (let c = 1; c <= ws.getRow(1).cellCount; c++) out.push(String(ws.getRow(1).getCell(c).value));
  return out;
};

const kvOf = (wb: Awaited<ReturnType<typeof load>>): Map<string, unknown> => {
  const m = new Map<string, unknown>();
  wb.getWorksheet('_tpl')!.eachRow((r) => m.set(String(r.getCell(1).value), r.getCell(2).value));
  return m;
};

const currentPublished = async (): Promise<{ id: string; version: number }> =>
  (await q<{ id: string; version: number }>(db, `SELECT id::text AS id, version FROM workflow_definitions WHERE status = 'published' ORDER BY version DESC LIMIT 1`))[0]!;

const createDraft = async (parent: number): Promise<number> => {
  const r = await admin.api.call('post', BASE, { parent_version: parent, reason: REASON });
  expect(r.status).toBe(201);
  expect(r.body).toMatchObject({ status: 'draft', parent_version: parent });
  return r.body.version as number;
};

const publishDraft = async (draft: number): Promise<void> => {
  const v = await admin.api.call('get', `${BASE}/${draft}`);
  expect(v.status).toBe(200);
  const r = await admin.api.call('post', `${BASE}/${draft}/publish`, { reason: REASON, confirm_text: `v${draft}` }, { 'If-Match': etag(v) });
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({ version: draft, status: 'published' });
};

interface TaskPick {
  code: string;
  stage: string;
  stream: string;
  template_id: string;
  sort_order: number;
}

describe('publishing a workflow version regenerates the stream templates', () => {
  it('reorders the tasks of a stream in the download when the draft is published', async () => {
    await db.query('SELECT tpl_sync_all()'); // settle the stored versions first
    // two consecutive active tasks of one stage of the published workflow (neither excluded from its stream template)
    const rows = await q<TaskPick>(db, `
      SELECT td.code, sd.code AS stage, sd.stream_code AS stream, d.template_id, td.sort_order
      FROM task_definitions td
      JOIN stage_definitions sd ON sd.id = td.stage_id AND sd.workflow_id = td.workflow_id
      JOIN workflow_definitions w ON w.id = td.workflow_id AND w.status = 'published'
      JOIN template_definitions d ON d.kind = 'stream' AND d.stream_code = sd.stream_code
      WHERE td.is_active AND sd.is_active
        AND NOT EXISTS (SELECT 1 FROM template_task_rules r WHERE r.task_code = td.code AND r.mode = 'exclude')
      ORDER BY sd.stream_code, sd.seq, td.sort_order`);
    const i = rows.findIndex((r, idx) => idx + 1 < rows.length && rows[idx + 1]!.stage === r.stage && rows[idx + 1]!.stream === r.stream);
    expect(i).toBeGreaterThanOrEqual(0);
    const a = rows[i]!;
    const b = rows[i + 1]!;
    const v0 = await versionOf(a.template_id);
    const m0 = await versionOf('TPL-MASTER');
    const before = await load((await downloadTemplate(admin.api, a.template_id)).buffer);
    const headersBefore = headersOf(before.getWorksheet('Data')!);
    const posBefore = (code: string): number => headersBefore.findIndex((h) => h.startsWith(`${code} `));
    expect(posBefore(a.code)).toBeGreaterThanOrEqual(0);
    expect(posBefore(b.code)).toBeGreaterThanOrEqual(0);
    expect(posBefore(a.code)).toBeLessThan(posBefore(b.code));

    const parent = await currentPublished();
    const draft = await createDraft(parent.version);
    const draftId = (await q<{ id: string }>(db, `SELECT id::text AS id FROM workflow_definitions WHERE version = $1`, [draft]))[0]!.id;
    // swap the two tasks' sequence in the draft only: the draft path must not re-issue the template (it still reads the published workflow)
    await db.query(`UPDATE task_definitions SET sort_order = CASE code WHEN $2 THEN $4::int WHEN $3 THEN $5::int END WHERE workflow_id = $1 AND code IN ($2, $3)`,
      [draftId, a.code, b.code, b.sort_order, a.sort_order]);
    expect(await versionOf(a.template_id)).toBe(v0);

    await publishDraft(draft);
    expect(await versionOf(a.template_id)).toBe(v0 + 1);
    // a pure reorder does not change the Master sheet: its columns are ordered by master column, not by task sequence
    expect(await versionOf('TPL-MASTER')).toBe(m0);

    const after = await load((await downloadTemplate(admin.api, a.template_id)).buffer);
    expect(kvOf(after).get('version')).toBe(v0 + 1);
    const headersAfter = headersOf(after.getWorksheet('Data')!);
    const posAfter = (code: string): number => headersAfter.findIndex((h) => h.startsWith(`${code} `));
    expect(posAfter(b.code)).toBeLessThan(posAfter(a.code));
  });

  it('re-issues the stream template and TPL-MASTER when the publish drops a master-mapped task', async () => {
    await db.query('SELECT tpl_sync_all()'); // settle the stored versions first
    const parent = await currentPublished();
    const draft = await createDraft(parent.version);
    const draftId = (await q<{ id: string }>(db, `SELECT id::text AS id FROM workflow_definitions WHERE version = $1`, [draft]))[0]!.id;
    // a task of the draft that carries a field mapped to a Master column: dropping it changes both templates.
    // Every such task has an active successor, so its predecessor links go first: publish validation refuses an
    // active task waiting on an inactive predecessor (089:244-246) — the editor itself requires clearing
    // dependents before deactivating (089:441-444).
    const pick = await q<{ id: string; code: string; stream: string; template_id: string }>(db, `
      SELECT td.id::text AS id, td.code, sd.stream_code AS stream, d.template_id
      FROM task_definitions td
      JOIN stage_definitions sd ON sd.id = td.stage_id AND sd.workflow_id = td.workflow_id
      JOIN template_definitions d ON d.kind = 'stream' AND d.stream_code = sd.stream_code
      WHERE td.workflow_id = $1 AND td.is_active AND NOT td.is_milestone_task
        AND EXISTS (SELECT 1 FROM template_task_fields f WHERE f.task_code = td.code AND f.is_active AND f.master_col IS NOT NULL)
      ORDER BY sd.stream_code, sd.seq, td.sort_order LIMIT 1`, [draftId]);
    expect(pick).toHaveLength(1);
    const task = pick[0]!;
    const v0 = await versionOf(task.template_id);
    const m0 = await versionOf('TPL-MASTER');
    await db.query(`DELETE FROM task_predecessors WHERE predecessor_id = $1`, [task.id]);
    await db.query(`UPDATE task_definitions SET is_active = false WHERE id = $1`, [task.id]);
    await publishDraft(draft);
    expect(await versionOf(task.template_id)).toBe(v0 + 1);
    expect(await versionOf('TPL-MASTER')).toBe(m0 + 1);
  });
});
