import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Setting history (migration 0940, SL-4). The history of a setting is read from the audit log (admin.settings view); a System Admin switches the history,
 * the restore and the row limit with a reason, If-Match and audit; a secret setting returns no rows. The suite puts the setting back to its default.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let reader: Actor;
const REASON = 'History settings for the audit week';
const DEFAULT = { enabled: true, restore: true, rows: 20 };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = $1::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'settings.history'`, [JSON.stringify(DEFAULT)]);
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);

describe('Setting history (0940)', () => {
  it('everyone signed in reads the switches, only a System Admin edits them (reason, If-Match, audit), a signed-out caller gets 401', async () => {
    for (const [who, can] of [[reader, false], [admin, true]] as [Actor, boolean][]) {
      const r = await who.api.call('get', '/settings/setting-history');
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ ...DEFAULT, can_edit: can });
    }
    expect((await new Api(app).raw('get', '/settings/setting-history')).status).toBe(401);
    const tag = etag(await admin.api.call('get', '/settings/setting-history'));
    const put = (who: Actor, body: unknown, t?: string) => who.api.call('put', '/settings/setting-history', body, t === undefined ? {} : { 'If-Match': t });
    expect((await put(reader, { ...DEFAULT, reason: REASON }, tag)).status).toBe(403);
    expect((await put(admin, { ...DEFAULT, reason: REASON })).status).toBe(428);
    expect((await put(admin, { enabled: true, restore: true, rows: 3, reason: REASON }, tag)).status).toBe(422);
    const ok = await put(admin, { enabled: true, restore: false, rows: 30, reason: REASON }, tag);
    expect(ok.status).toBe(200);
    expect((await put(admin, { enabled: true, restore: false, rows: 30, reason: REASON }, etag(ok))).status).toBe(409);
    const rows = await q<{ after: any }>(db, `SELECT after FROM audit_log WHERE entity_type = 'setting' AND entity_id = 'settings.history' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]?.after).toMatchObject({ restore: false, rows: 30 });
    await put(admin, { ...DEFAULT, reason: REASON }, etag(ok));
  });

  it('reads the history of a setting for the Settings screen only, and returns nothing for a secret key', async () => {
    expect((await reader.api.call('get', '/settings/history?key=settings.history')).status).toBe(403);
    const r = await admin.api.call('get', '/settings/history?key=settings.history&limit=5');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ key: 'settings.history', enabled: true });
    expect((r.body as { items: unknown[] }).items.length).toBeLessThanOrEqual(5);
    const s = await admin.api.call('get', '/settings/history?key=security.api_token');
    expect(s.status).toBe(200);
    expect((s.body as { items: unknown[] }).items).toHaveLength(0);
  });
});
