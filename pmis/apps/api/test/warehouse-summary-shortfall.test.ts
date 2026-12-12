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
    const code = `SF-${Date.now().toString(36)}`.toUpperCase();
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

  it('the Settings door: read, save with a reason and If-Match, audited with before and after, refused outside 1 to 365', async () => {
    const cur = await admin.api.call('get', '/warehouse/summary-settings');
    expect(cur.status).toBe(200);
    expect(cur.body.need_days).toBe(90);
    const noReason = await admin.api.call('put', '/warehouse/summary-settings', { need_days: 30 });
    expect(noReason.status).toBe(422);
    for (const bad of [0, 366, 1.5]) expect((await admin.api.call('put', '/warehouse/summary-settings', { need_days: bad, reason: 'bad window test' })).status, String(bad)).toBe(422);
    const stale = await admin.api.call('put', '/warehouse/summary-settings', { need_days: 30, reason: 'stale test' }, { 'If-Match': '"99"' });
    expect(stale.status).toBe(412);
    const saved = await admin.api.call('put', '/warehouse/summary-settings', { need_days: 30, reason: 'Shorter planning window' }, { 'If-Match': `"${cur.body.version}"` });
    expect(saved.status).toBe(200);
    expect(saved.body.need_days).toBe(30);
    const rows = await db.query(`SELECT before, after, reason FROM audit_log WHERE action = 'wh_summary_need_days_update' ORDER BY id DESC LIMIT 1`);
    expect(rows.rows[0]).toMatchObject({ before: { need_days: 90 }, after: { need_days: 30 }, reason: 'Shorter planning window' });
    // the stock summary now reads the saved window; put the default back
    expect((await admin.api.call('get', '/warehouse/stock?limit=5')).status).toBe(200);
    const back = await admin.api.call('put', '/warehouse/summary-settings', { need_days: 90, reason: 'Back to the default window' });
    expect(back.status).toBe(200);
  });
});
