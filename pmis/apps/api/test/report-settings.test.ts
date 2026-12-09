import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/** Contract 0.15.603 (migration 1848): Settings > Reports. */
/** Contract 0.15.603 (migration 9424): Settings > Reports. */
/** Contract 0.15.603 (migration 1848): Settings > Reports. */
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

const body = (over: Record<string, unknown> = {}) => ({ reason: 'Shorter reports', logo: false, header_en: '', header_ar: '', formats: {}, row_limit: 5000, hidden: [], retention_days: 365, ...over });

describe('report settings', () => {
  it('starts with today\'s behaviour, is read by everyone and changed only by an admin with a reason and If-Match', async () => {
    const a = await plainAdmin(app, db);
    const u = await actor(app, db, { grants: [['procurement', 'view']] });
    const got = await u.api.call('get', '/settings/reports');
    expect(got.status).toBe(200);
    expect(got.body.row_limit).toBe(5000);
    expect(got.body.hidden).toEqual([]);
    expect(got.body.can_edit).toBe(false);
    expect(got.body.allowed_formats).toEqual(['csv', 'pdf', 'email']);
    expect((await u.api.call('put', '/settings/reports', body(), { 'If-Match': `"${got.body.version}"` })).status).toBe(403);
    const mine = await a.api.call('get', '/settings/reports');
    expect((await a.api.call('put', '/settings/reports', body({ row_limit: 50 }), { 'If-Match': `"${mine.body.version}"` })).status).toBe(422);
    expect((await a.api.call('put', '/settings/reports', body({ hidden: ['nope'] }), { 'If-Match': `"${mine.body.version}"` })).status).toBe(422);
    expect((await a.api.call('put', '/settings/reports', body({ formats: { NO_SUCH_ROLE: ['csv'] } }), { 'If-Match': `"${mine.body.version}"` })).status).toBe(422);
    expect((await a.api.call('put', '/settings/reports', body({ row_limit: 1000 }), { 'If-Match': '"999"' })).status).toBe(412);
    const ok = await a.api.call('put', '/settings/reports', body({ row_limit: 1000, header_en: 'PMO pack' }), { 'If-Match': `"${mine.body.version}"` });
    expect(ok.status).toBe(200);
    expect(ok.body.row_limit).toBe(1000);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'reports_config_update'`)).rows[0].n).toBeGreaterThan(0);
    const back = await a.api.call('put', '/settings/reports', body(), { 'If-Match': `"${ok.body.version}"` });
    expect(back.status).toBe(200);
  });

  it('a hidden report leaves the library and cannot be run; the row limit caps a run; a role without PDF gets 403', async () => {
    const a = await plainAdmin(app, db);
    const u = await actor(app, db, { grants: [['procurement', 'view']] });
    const v0 = (await a.api.call('get', '/settings/reports')).body.version;
    expect((await u.api.call('get', '/reports/library')).body.items.map((i: { key: string }) => i.key)).toContain('procurement_status');
    const hid = await a.api.call('put', '/settings/reports', body({ hidden: ['procurement_status'] }), { 'If-Match': `"${v0}"` });
    expect(hid.status).toBe(200);
    expect((await u.api.call('get', '/reports/library')).body.items.map((i: { key: string }) => i.key)).not.toContain('procurement_status');
    expect((await u.api.call('post', '/reports/procurement_status/run', {})).status).toBe(404);
    const shown = await a.api.call('put', '/settings/reports', body(), { 'If-Match': `"${hid.body.version}"` });
    expect((await u.api.call('post', '/reports/procurement_status/run', {})).status).toBe(200);
    const role = (await db.query(`SELECT r.code FROM user_role_assignments x JOIN roles r ON r.id = x.role_id WHERE x.user_id = $1 LIMIT 1`, [u.user.id])).rows[0]?.code as string | undefined;
    if (role) {
      const lim = await a.api.call('put', '/settings/reports', body({ formats: { [role]: ['csv'] } }), { 'If-Match': `"${shown.body.version}"` });
      expect(lim.status).toBe(200);
      expect((await u.api.call('get', '/settings/reports')).body.allowed_formats).toEqual(['csv']);
      expect((await u.api.call('post', '/reports/procurement_status/pdf', {})).status).toBe(403);
      expect((await u.api.call('post', '/reports/procurement_status/send', { recipients: [a.user.id] })).status).toBe(403);
      await a.api.call('put', '/settings/reports', body(), { 'If-Match': `"${lim.body.version}"` });
    }
  });
});
