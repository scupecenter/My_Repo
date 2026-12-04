import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/**
 * RG-WH: the stock summary carries the Need and Shortfall rows. They are read from the same need lines as GET /warehouse/demand (no second calculation, no new table).
 * Central rows only; a site row carries null. The window is `need_days` or the setting warehouse.summary_need_days (default 90).
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('Warehouse stock summary: Need and Shortfall', () => {
  it('central rows carry need and a shortfall that is never negative and never above the need; the setting is seeded with 90 days', async () => {
    const code = `SF-${Date.now().toString(36)}`;
    const made = await admin.api.call('post', '/warehouse/items', { code, name_en: `Shortfall ${code}`, uom: 'pcs', reason: 'summary shortfall test item' });
    expect(made.status).toBe(201);
    const res = await admin.api.call('get', `/warehouse/stock?item_id=${made.body.id}`);
    expect(res.status).toBe(200);
    const row = res.body.items[0];
    expect(row).toMatchObject({ item_code: code, site_id: null, need: 0, shortfall: 0 });
    expect(row.shortfall).toBeGreaterThanOrEqual(0);
    const s = await db.query(`SELECT value FROM settings WHERE key = 'warehouse.summary_need_days'`);
    expect(s.rows[0].value).toBe(90);
  });

  it('a site row carries null, and a window outside 1 to 365 is refused', async () => {
    const site = (await db.query(`SELECT id FROM sites WHERE is_active LIMIT 1`)).rows[0]?.id as string | undefined;
    if (site) {
      const res = await admin.api.call('get', `/warehouse/stock?site_id=${site}`);
      expect(res.status).toBe(200);
      for (const r of res.body.items as { need: number | null; shortfall: number | null }[]) expect(r).toMatchObject({ need: null, shortfall: null });
    }
    for (const bad of ['0', '366', 'x']) {
      const res = await admin.api.call('get', `/warehouse/stock?need_days=${bad}`);
      expect(res.status, bad).toBe(422);
    }
    expect((await admin.api.call('get', '/warehouse/stock?need_days=30')).status).toBe(200);
  });
});
