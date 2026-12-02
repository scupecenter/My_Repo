import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor, makeSite, plainAdmin } from './wf-helpers';

/**
 * GET /project-status/agile-trend (getProjectStatusAgileTrend): the agile indicators read the frozen weekly site_snapshots, grouped per
 * snapshot date and overall status with the Project Status item counts. Region reach is enforced, from/to and region_id are validated.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let viewer: Actor;
let nobody: Actor;
const R = 5;
const OTHER = 6;
const D1 = '1999-01-01';
const D2 = '1999-01-08';
const siteIds: string[] = [];

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  viewer = await actor(app, db, { regions: [R], grants: [['dashboard', 'view']] });
  nobody = await actor(app, db, { grants: [['sites', 'view']] });
  const a = await makeSite(db, R, { prefix: 'AGT' });
  const b = await makeSite(db, R, { prefix: 'AGT' });
  const c = await makeSite(db, OTHER, { prefix: 'AGO' });
  siteIds.push(a.id, b.id, c.id);
  const snap = (d: string, siteId: string, region: number, status: string, items: string) =>
    db.query(
      `INSERT INTO site_snapshots (snapshot_date, site_id, region_id, overall_status, ms, streams, items) VALUES ($1::date, $2, $3, $4, '{}', '{}', $5::jsonb)`,
      [d, siteId, region, status, items]);
  await snap(D1, a.id, R, 'on_track', '{"1.1": [2, 4, 6, true]}');
  await snap(D1, b.id, R, 'late', '{"1.1": [1, 3, 6, true]}');
  await snap(D1, c.id, OTHER, 'on_track', '{"1.1": [9, 9, 9, true]}');
  await snap(D2, a.id, R, 'on_track', '{"1.1": [3, 4, 6, true]}');
});
afterAll(async () => {
  await db.query(`DELETE FROM site_snapshots WHERE site_id = ANY($1::uuid[]) AND snapshot_date IN ($2::date, $3::date)`, [siteIds, D1, D2]);
  await db.end();
  await app.close();
});

describe('GET /project-status/agile-trend', () => {
  it('groups the frozen snapshots per date with the status and item counts', async () => {
    const res = await admin.api.call('get', `/project-status/agile-trend?from=${D1}&to=1999-12-31`);
    expect(res.status).toBe(200);
    const items = res.body.items as { taken_on: string; sites: number; by_status: Record<string, number>; items_done: number; items_applicable: number; items_planned: number }[];
    expect(items.map((i) => i.taken_on)).toEqual([D1, D2]);
    const d1 = items[0]!;
    expect(d1.sites).toBe(3);
    expect(d1.by_status).toEqual({ on_track: 2, late: 1 });
    expect(d1.items_done).toBe(12);
    expect(d1.items_applicable).toBe(16);
    expect(d1.items_planned).toBe(21);
    const d2 = items[1]!;
    expect(d2.sites).toBe(1);
    expect(d2.items_done).toBe(3);
  });

  it('honours region_id and the caller regions', async () => {
    const one = await admin.api.call('get', `/project-status/agile-trend?from=${D1}&to=1999-12-31&region_id=${R}`);
    expect(one.status).toBe(200);
    expect((one.body.items as { sites: number }[])[0]!.sites).toBe(2);
    const mine = await viewer.api.call('get', `/project-status/agile-trend?from=${D1}&to=${D1}`);
    expect(mine.status).toBe(200);
    expect((mine.body.items as { sites: number }[])[0]!.sites).toBe(2);
  });

  it('validates region_id and the dates, and refuses a caller without the dashboard module', async () => {
    expect((await admin.api.call('get', '/project-status/agile-trend?region_id=8')).status).toBe(422);
    expect((await admin.api.call('get', '/project-status/agile-trend?region_id=0')).status).toBe(422);
    expect((await admin.api.call('get', '/project-status/agile-trend?from=not-a-date')).status).toBe(422);
    expect((await admin.api.call('get', '/project-status/agile-trend?to=2026-13-01')).status).toBe(422);
    expect((await nobody.api.call('get', '/project-status/agile-trend')).status).toBe(403);
  });
});
