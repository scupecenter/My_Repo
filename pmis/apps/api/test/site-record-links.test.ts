import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/** Item 28 (migration 1528, contract 0.15.1528): GET /sites/{id}/record-links - linked records of a site, dated by approval date else creation date, rights per register. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let siteOnly: Actor;
const R = 5;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  siteOnly = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [R], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('record links of a site', () => {
  it('lists linked records with their lines; a caller without the register view right sees neither the record nor the line', async () => {
    const site = await makeSite(db, R);
    const ins = async (key: string, data: Record<string, unknown>, approved: string | null) => (await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data, approved_at, created_at)
       VALUES ($1, $2, $3, $4, false, true, 'approved', 1, 3, 0, $5, $6::jsonb, $7, '2026-11-01') RETURNING entity_id::text AS e`,
      [randomUUID(), key, site.id, R, admin.user.id, JSON.stringify(data), approved])).rows[0].e as string;
    const order = await ins('procurement', { pr_no: 'PR-L1' }, '2026-11-10');
    const grn = await ins('warehouse', { procurement_order_id: order }, null);
    await ins('warehouse', { note: 'unlinked' }, null);
    const r = await admin.api.call('get', `/sites/${site.id}/record-links`);
    expect(r.status).toBe(200);
    expect(r.body.edges).toEqual([{ from: order, to: grn, field: 'procurement_order_id' }]);
    const byId = Object.fromEntries((r.body.records as { entity_id: string; date: string }[]).map((x) => [x.entity_id, x.date]));
    expect(Object.keys(byId).sort()).toEqual([order, grn].sort());
    expect(byId[order]).toBe('2026-11-10');   // approval date
    expect(byId[grn]).toBe('2026-11-01');     // creation date fallback
    const hidden = await siteOnly.api.call('get', `/sites/${site.id}/record-links`);
    expect(hidden.status).toBe(200);
    expect(hidden.body).toEqual({ records: [], edges: [] });
  });
});
