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

  it('seeds no matrix holder and is a part of the data reset', async () => {
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'contract_boq' AND region_id IS NULL`);
    // 4148: the default global L1 and L3 cells exist (no assignee is named by the migration); the owner names holders in Settings
    expect(holders.rows[0].n).toBe(2);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'contract_boq'`);
    expect(part.rowCount).toBe(1);
  });
});
