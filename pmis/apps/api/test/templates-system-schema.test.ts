import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { downloadTemplate, load, uploadFile } from './tpl-helpers';
import { plainAdmin } from './wf-helpers';

/**
 * DAY1-1: the import template of every register is checked against the system schema, not against a hand-kept list. For each active data_import template:
 * the header row of the downloaded Data sheet is the header list of `tpl_columns(register_key)` (the system's own column source), in the same order; the
 * checksum written in the hidden _tpl sheet is `tpl_header_checksum` of that list; the unchanged file goes through the import pipeline and every column is recognised (the only refusal is "no data rows"); and every `field` column of the template is a field of that register
 * in `register_fields`. A field added to or removed from a register therefore cannot leave a template out of step. The suites that issue new template versions share the advisory lock 770101.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(770101)'); });
afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770101)'); });
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('import templates follow the system schema (DAY1-1)', () => {
  it('every data_import template: downloaded headers, checksum and fields match the system columns', async () => {
    const admin = await plainAdmin(app, db);
    const list = await admin.api.call('get', '/templates');
    expect(list.status).toBe(200);
    const items = (list.body.items as { template_id: string; kind: string; register_key: string | null; is_active: boolean }[])
      .filter((i) => i.kind === 'data_import' && i.is_active && i.register_key);
    expect(items.length).toBeGreaterThan(0);
    for (const t of items) {
      const sys = (await q<{ cols: { code: string; header: string; kind: string }[]; sum: string }>(db,
        `SELECT tpl_columns($1) AS cols, tpl_header_checksum(tpl_columns($1)) AS sum`, [t.register_key]))[0]!;
      const dl = await downloadTemplate(admin.api, t.template_id);
      expect(dl.status, t.template_id).toBe(200);
      const wb = await load(dl.buffer);
      const data = wb.getWorksheet('Data')!;
      const headers: string[] = [];
      for (let c = 1; c <= data.getRow(1).cellCount; c++) headers.push(String(data.getRow(1).getCell(c).value));
      expect(headers, t.template_id).toEqual(sys.cols.map((c) => c.header));
      const kv = new Map<string, unknown>();
      wb.getWorksheet('_tpl')!.eachRow((r) => kv.set(String(r.getCell(1).value), r.getCell(2).value));
      expect(kv.get('header_checksum'), t.template_id).toBe(sys.sum);
      // the pipeline: the unchanged file recognises every column. It has no data rows, so the only refusal left is "empty", never a header, version or template one
      const up = await uploadFile(admin.api, dl.buffer);
      const answer = JSON.stringify(up.body);
      expect(answer, t.template_id).not.toMatch(/checksum_mismatch|outdated_version|wrong_template|template_unknown_or_inactive|tpl_missing/);
      expect(answer, t.template_id).toContain('empty');
      const fields = new Set((await q<{ code: string }>(db, `SELECT code FROM register_fields WHERE register_key = $1`, [t.register_key])).map((r) => r.code));
      for (const c of sys.cols.filter((x) => x.kind === 'field')) expect(fields.has(c.code), `${t.template_id}: ${c.code}`).toBe(true);
    }
  });
});
