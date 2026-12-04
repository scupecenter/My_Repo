import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { downloadTemplate, load } from './tpl-helpers';
import { plainAdmin } from './wf-helpers';

/** TPL-DISMANTLE: the Dismantle register issues its approved Excel template through the generic register download (0037 seed, renamed by 0156). */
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

describe('TPL-DISMANTLE', () => {
  it('is an active register template of the dismantle register, keyed by site and part', async () => {
    const r = await q<{ register_key: string; kind: string; is_active: boolean }>(db, `SELECT register_key, kind, is_active FROM template_definitions WHERE template_id = 'TPL-DISMANTLE'`);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ register_key: 'dismantle', kind: 'register', is_active: true });
  });

  it('downloads as a workbook that carries its own template ID and the identity columns', async () => {
    const admin = await plainAdmin(app, db);
    const dl = await downloadTemplate(admin.api, 'TPL-DISMANTLE');
    expect(dl.status).toBe(200);
    const wb = await load(dl.buffer);
    const meta = new Map<string, string>();
    wb.getWorksheet('_tpl')!.eachRow((row) => meta.set(row.getCell(1).text, row.getCell(2).text));
    expect(meta.get('template_id')).toBe('TPL-DISMANTLE');
    const heads = wb.worksheets.filter((w) => w.name !== '_tpl').flatMap((w) => (w.getRow(1).values as unknown[]).map((v) => String(v ?? '')));
    expect(heads.some((h) => /site/i.test(h))).toBe(true);
  });
});
