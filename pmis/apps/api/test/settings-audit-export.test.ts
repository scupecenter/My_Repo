import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp } from './helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';
import { G } from './reg-helpers';

/**
 * C2-5 (migration 10360): export/print of the general settings audit log — GET
 * /settings/audit/export (JSON/CSV) with actor/date/setting/section filters. The suite runs in
 * its own database (TEST_DATABASE_URL_SSA): the rows are the audit rows the settings saves
 * already write, read through the same reader as the Audit Log screen.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor; // a System Admin
let plain: Actor; // a user with the Sites module only

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_SSA as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_SSA });
  await db.connect();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const seed = async (entityId: string, action: string) => {
  await q(db, `INSERT INTO audit_log (action, entity_type, entity_id, actor_id, before, after, reason)
    VALUES ($1, 'setting', $2, $3, '{"session.idle_hours": 8}'::jsonb, '{"session.idle_hours": 4}'::jsonb, 'Shorter sessions')`,
    [action, entityId, admin.user.id]);
};

describe('settings audit export (C2-5)', () => {
  beforeEach(async () => {
    await q(db, `DELETE FROM audit_log WHERE entity_type = 'setting' AND entity_id IN ('ops.limits', 'ui.features')`);
    await seed('ops.limits', 'ops_limits_update');
    await seed('ui.features', 'ui_features_update');
  });

  it('a System Admin downloads the settings rows as JSON, newest first; a plain user gets 403', async () => {
    expect((await plain.api.call('get', '/settings/audit/export?format=json')).status).toBe(403);
    const res = await admin.api.call('get', '/settings/audit/export?format=json');
    expect(res.status).toBe(200);
    expect(String(res.headers['content-disposition'] ?? '')).toContain('settings-audit-');
    const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body;
    expect(body.row_count).toBe(2);
    expect(body.items.map((r: { setting: string }) => r.setting).sort()).toEqual(['ops.limits', 'ui.features']);
    expect(body.items[0]).toMatchObject({ action: expect.any(String), reason: 'Shorter sessions' });
    expect(body.retention.note).toMatch(/append-only/);
  });

  it('filters by setting and by section, and answers CSV', async () => {
    const bySetting = await admin.api.call('get', '/settings/audit/export?format=json&setting=ops.limits');
    const b1 = typeof bySetting.body === 'string' ? JSON.parse(bySetting.body) : bySetting.body;
    expect(b1.row_count).toBe(1);
    expect(b1.items[0].setting).toBe('ops.limits');
    const bySection = await admin.api.call('get', '/settings/audit/export?format=json&section=ui');
    const b2 = typeof bySection.body === 'string' ? JSON.parse(bySection.body) : bySection.body;
    expect(b2.row_count).toBe(1);
    expect(b2.items[0].setting).toBe('ui.features');
    const csv = await admin.api.call('get', '/settings/audit/export?format=csv');
    expect(csv.status).toBe(200);
    expect(String(csv.headers['content-type'] ?? '')).toContain('text/csv');
    expect(String(csv.body)).toContain('id,at,actor,actor_employee_id,action,setting,reason,before,after');
  });

  it('probe=true answers only the count envelope', async () => {
    const res = await admin.api.call('get', '/settings/audit/export?format=json&probe=true');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ row_count: 2, async_required: false, section_narrowed: false });
    expect(res.body.max_rows).toEqual(expect.any(Number));
  });

  it('validates: a bad actor id and a reversed date range are 422', async () => {
    expect((await admin.api.call('get', '/settings/audit/export?actor=not-a-uuid')).status).toBe(422);
    expect((await admin.api.call('get', '/settings/audit/export?from=2026-12-02T00:00:00Z&to=2026-12-01T00:00:00Z')).status).toBe(422);
  });
});
