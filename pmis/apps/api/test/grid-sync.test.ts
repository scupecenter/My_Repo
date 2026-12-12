import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** FT2-12 (migration 8612): grid sync fields on the GECOL power register. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('grid sync on the GECOL register', () => {
  it('lists the grid sync fields', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; fields: { code: string }[] }[]).find((r) => r.register_key === 'gecol');
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['grid_sync_status', 'grid_sync_date', 'grid_checked_date', 'grid_supply_kind', 'grid_load_kva', 'grid_outages']));
  });

  it('seeds the lists and the section', async () => {
    const vals = await db.query(`SELECT count(*)::int AS n FROM list_values WHERE catalogue_code IN ('GridSyncStatus', 'GridSupplyKind')`);
    expect(vals.rows[0].n).toBe(8);
    const sec = await db.query(`SELECT 1 FROM register_sections WHERE register_key = 'gecol' AND name_en = 'Grid sync'`);
    expect(sec.rowCount).toBe(1);
  });
});
