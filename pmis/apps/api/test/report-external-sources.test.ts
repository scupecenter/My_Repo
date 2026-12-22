import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/** DIRECT-ACT-47 (migration 10102): external data sources for the Report Center dashboards. */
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

const SECRET = 'act47-test-secret-value';
const body = (over: Record<string, unknown> = {}) => ({
  id: null, code: 'act47-source', name_en: 'External KPIs', name_ar: 'مؤشرات خارجية',
  project_id: null, region_id: null,
  endpoint_url: 'https://93.184.216.34/report.json', auth_header: 'Authorization',
  secret: SECRET, clear_secret: false, enabled: false, refresh_minutes: 30,
  reason: 'Configure external report source', ...over,
});

describe('report external sources (10102)', () => {
  it('saves sealed, never returns the secret, tests, activates, reads blocked when off, deletes audited', async () => {
    const admin = await plainAdmin(app, db);
    expect((await admin.api.call('put', '/exports/external-sources', body({ endpoint_url: 'http://93.184.216.34/x' }))).status).toBe(422);
    const saved = await admin.api.call('put', '/exports/external-sources', body());
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ code: 'act47-source', enabled: false, has_secret: true });
    expect(JSON.stringify(saved.body)).not.toContain(SECRET);
    const id = saved.body.id as string;
    try {
      const list = await admin.api.call('get', '/exports/external-sources');
      expect(list.status).toBe(200);
      expect(JSON.stringify(list.body)).not.toContain(SECRET);
      expect(list.body.sources.some((s: { id: string }) => s.id === id)).toBe(true);
      // Deactivated: invisible on the dashboard and its live read is blocked.
      const visibleOff = await admin.api.call('get', '/exports/external-sources/visible');
      expect(visibleOff.body.sources.some((s: { id: string }) => s.id === id)).toBe(false);
      const readOff = await admin.api.call('get', `/exports/external-sources/${id}/read`);
      expect(readOff.status).toBe(200);
      expect(readOff.body.status).toBe('blocked');
      // Connection test is recorded without any secret in the answer.
      const tested = await admin.api.call('post', `/exports/external-sources/${id}/test`, { reason: 'Test external source' });
      expect(tested.status).toBe(200);
      expect(['ok', 'blocked', 'failed']).toContain(tested.body.test_status);
      expect(JSON.stringify(tested.body)).not.toContain(SECRET);
      // Activate from the screen: now visible for the dashboard cards.
      const on = await admin.api.call('put', '/exports/external-sources', body({ id, secret: undefined, enabled: true, reason: 'Activate external source' }));
      expect(on.status).toBe(200);
      expect(on.body).toMatchObject({ enabled: true, has_secret: true });
      const visibleOn = await admin.api.call('get', '/exports/external-sources/visible');
      expect(visibleOn.body.sources.some((s: { id: string }) => s.id === id)).toBe(true);
      const read = await admin.api.call('get', `/exports/external-sources/${id}/read`);
      expect(read.status).toBe(200);
      expect(['ok', 'blocked', 'failed']).toContain(read.body.status);
      expect(JSON.stringify(read.body)).not.toContain(SECRET);
    } finally {
      const deleted = await admin.api.call('delete', `/exports/external-sources/${id}`, { reason: 'Delete external source' });
      expect(deleted.status).toBe(200);
      expect(deleted.body).toMatchObject({ deleted: true });
    }
    const rows = await db.query(
      `SELECT action FROM audit_log WHERE entity_id = $1 AND action LIKE 'report_external_source%' ORDER BY id`, [id]);
    expect(rows.rows.map((r: { action: string }) => r.action)).toEqual([
      'report_external_source_save', 'report_external_source_tested',
      'report_external_source_save', 'report_external_source_delete',
    ]);
    const gone = await admin.api.call('get', `/exports/external-sources/${id}/read`);
    expect(gone.status).toBe(404);
  });
});
