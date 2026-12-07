import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Migration 1130: G-1, the Contract Quantities (BOQ) register. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('contract_boq register', () => {
  it('is listed with two levels, its fields and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; fields: { code: string }[] }[]).find((r) => r.register_key === 'contract_boq');
    expect(def?.approval_levels).toBe(2);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['boq_no', 'item_desc', 'package', 'site_type']));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-CONTRACT-BOQ' AND register_key = 'contract_boq'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('seeds the default matrix holders (migration 4159, R-G16) and is a part of the data reset', async () => {
    const holders = await db.query(`SELECT c.level, string_agg(r.code, ',' ORDER BY r.code COLLATE "C") AS roles FROM matrix_cells c JOIN matrix_cell_assignees a ON a.cell_id = c.id JOIN roles r ON r.id = a.ref_id WHERE c.register_key = 'contract_boq' AND c.region_id IS NULL AND c.task_def_id IS NULL GROUP BY c.level ORDER BY c.level`);
    expect(holders.rows).toEqual([{ level: 1, roles: 'PROJ_SUPPORT' }, { level: 3, roles: 'CW_TL' }]);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'contract_boq'`);
    expect(part.rowCount).toBe(1);
  });
});
