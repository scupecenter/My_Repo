import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';
import { headersMatchWithAliases } from '../src/templates/header-aliases';

/**
 * Drift guard: every active column of a register (register_fields) is also in the column admin screen (the form), in the register template (tpl_columns,
 * the source of the template header, the export of the template and the import map: the import finds a column by its header in the template version).
 * A column that is added or reactivated in one place and missing in another fails here, with the register and the code in the message.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('register columns drift', () => {
  it('every active register column is in the template columns', async () => {
    const regs = await q<{ register_key: string }>(db, `SELECT register_key FROM register_definitions ORDER BY register_key`);
    expect(regs.length).toBeGreaterThan(10);
    const missing: string[] = [];
    for (const r of regs) {
      const active = await q<{ code: string }>(db, `SELECT code FROM register_fields WHERE register_key = $1 AND is_active`, [r.register_key]);
      const cols = (await q<{ c: { kind: string; code: string }[] }>(db, `SELECT tpl_columns($1) AS c`, [r.register_key]))[0]!.c;
      const inTemplate = new Set(cols.filter((c) => c.kind === 'field').map((c) => c.code));
      for (const f of active) if (!inTemplate.has(f.code)) missing.push(`${r.register_key}.${f.code}`);
    }
    expect(missing).toEqual([]);
  });

  it('every active register column is on the column admin screen (the form)', async () => {
    const admin = await plainAdmin(app, db, true);
    const regs = await q<{ register_key: string }>(db, `SELECT register_key FROM register_definitions ORDER BY register_key`);
    const missing: string[] = [];
    for (const r of regs) {
      const active = await q<{ code: string }>(db, `SELECT code FROM register_fields WHERE register_key = $1 AND is_active`, [r.register_key]);
      const res = await admin.api.call('get', `/registers/${r.register_key}/fields`);
      expect(res.status, r.register_key).toBe(200);
      const codes = new Set((res.body.fields as { code: string }[]).map((f) => f.code));
      for (const f of active) if (!codes.has(f.code)) missing.push(`${r.register_key}.${f.code}`);
    }
    expect(missing).toEqual([]);
  });

  it('the export header of the current template names every active register column (no empty header)', async () => {
    const regs = await q<{ register_key: string }>(db, `SELECT register_key FROM register_definitions ORDER BY register_key`);
    const bad: string[] = [];
    for (const r of regs) {
      const active = await q<{ code: string }>(db, `SELECT code FROM register_fields WHERE register_key = $1 AND is_active`, [r.register_key]);
      // the export writes exactly this header row (templates.service: head.value = c.header)
      const cols = (await q<{ c: { kind: string; code: string; header: string }[] }>(db, `SELECT tpl_columns($1) AS c`, [r.register_key]))[0]!.c;
      const byCode = new Map(cols.filter((c) => c.kind === 'field').map((c) => [c.code, c.header]));
      for (const f of active) {
        const h = byCode.get(f.code);
        if (h === undefined || h.trim() === '') bad.push(`${r.register_key}.${f.code}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('the import map resolves every active register column from the export header of the same template', async () => {
    const regs = await q<{ register_key: string }>(db, `SELECT register_key FROM register_definitions ORDER BY register_key`);
    const bad: string[] = [];
    for (const r of regs) {
      const cols = (await q<{ c: { kind: string; code: string; header: string }[] }>(db, `SELECT tpl_columns($1) AS c`, [r.register_key]))[0]!.c;
      // 0640: the upload resolves the file header row against the issued template by label or alias (import.service aliasesOf + headersMatchWithAliases)
      const aliasRows = await q<{ code: string; import_aliases: string[] }>(db, `SELECT code, import_aliases FROM register_fields WHERE register_key = $1 AND cardinality(import_aliases) > 0`, [r.register_key]);
      const aliases = new Map(aliasRows.map((a) => [a.code, a.import_aliases]));
      if (!headersMatchWithAliases(cols, cols.map((c) => c.header), aliases)) bad.push(r.register_key);
    }
    expect(bad).toEqual([]);
  });
});
