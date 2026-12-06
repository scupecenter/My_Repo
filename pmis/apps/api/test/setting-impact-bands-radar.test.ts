import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** Affected-preview of the health bands and the expiry radar (migration 4101, SL-7): a read with the right of the save, counts only, nothing stored. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let reader: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const post = (who: Actor, body: unknown) => who.api.call('post', '/settings/impact-preview', body);

describe('Setting impact preview, health bands and expiry radar (4101)', () => {
  it('previews the health bands with consistent counts and stores nothing', async () => {
    const before = await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM audit_log WHERE entity_type = 'setting'`);
    const r = await post(admin, { key: 'dashboard.health_bands', body: { green: 99, amber: 98 } });
    expect(r.status).toBe(200);
    const b = r.body as { key: string; regions: number; now: Record<string, number>; after: Record<string, number>; changed: number; samples: unknown[] };
    expect(b.key).toBe('dashboard.health_bands');
    const sum = (o: Record<string, number>) => (o.green ?? 0) + (o.amber ?? 0) + (o.red ?? 0);
    expect(sum(b.now)).toBe(b.regions);
    expect(sum(b.after)).toBe(b.regions);
    expect(b.samples.length).toBeLessThanOrEqual(10);
    const after = await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM audit_log WHERE entity_type = 'setting'`);
    expect(after[0]?.n).toBe(before[0]?.n);
  });

  it('refuses bands where green is not above amber, and a caller without the right', async () => {
    expect((await post(admin, { key: 'dashboard.health_bands', body: { green: 70, amber: 70 } })).status).toBe(422);
    expect((await post(admin, { key: 'dashboard.health_bands', body: { green: 101, amber: 50 } })).status).toBe(422);
    expect((await post(reader, { key: 'dashboard.health_bands', body: { green: 85, amber: 70 } })).status).toBe(403);
    expect((await new Api(app).raw('post', '/settings/impact-preview', { key: 'dashboard.health_bands', body: { green: 85, amber: 70 } })).status).toBe(401);
  });

  it('previews the expiry radar per register, with newly and left counts that add up', async () => {
    const body = { enabled: true, registers: [{ register_key: 'warehouse', field: 'expiry_date', lead_days: [365], enabled: true }] };
    const r = await post(admin, { key: 'expiry.radar', body });
    expect(r.status).toBe(200);
    const b = r.body as { key: string; now: number; after: number; items: { now: number; after: number; newly: number; left: number }[] };
    expect(b.key).toBe('expiry.radar');
    expect(b.after).toBe(b.items.reduce((s, i) => s + i.after, 0));
    for (const i of b.items) expect(i.after).toBe(i.now + i.newly - i.left);
    const off = await post(admin, { key: 'expiry.radar', body: { enabled: false, registers: body.registers } });
    expect((off.body as { after: number }).after).toBe(0);
  });

  it('refuses a bad expiry radar body and a caller without the right', async () => {
    expect((await post(admin, { key: 'expiry.radar', body: { enabled: true } })).status).toBe(422);
    expect((await post(reader, { key: 'expiry.radar', body: { enabled: true, registers: [] } })).status).toBe(403);
  });
});
