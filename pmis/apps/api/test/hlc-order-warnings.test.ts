import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/** G-C6 (4206): configurable HLC order warnings, seeded off; admin-only, validated, versioned, audited. */
let app: NestExpressApplication;
let db: PgClient;
const codesOf = (body: { errors?: { code: string }[] }): string[] => (body.errors ?? []).map((e) => e.code).sort();
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('HLC order warnings (G-C6)', () => {
  it('is off by default, validates the chains against the active HLC date fields, versions and audits a change', async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call('get', '/settings/hlc-order-warnings');
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    expect(cur.body.chains[0]).toEqual(['hlc_approval_date', 'link_received_date', 'installation_date', 'tx_link_tested_date', 'in_service_date']);
    const codes = cur.body.fields.map((f: { code: string }) => f.code);
    expect(codes).toContain('in_service_date');
    expect(codes).not.toContain('request_date');
    const etag = cur.headers.etag as string;
    const bad = await admin.api.call('put', '/settings/hlc-order-warnings', { reason: 'HLC draft', enabled: true, chains: [['link_received_date', 'meter_no'], ['installation_date']] }, { 'If-Match': etag });
    expect(bad.status).toBe(422);
    expect(codesOf(bad.body)).toEqual(['invalid', 'unknown_field']);
    const dup = await admin.api.call('put', '/settings/hlc-order-warnings', { reason: 'HLC draft', enabled: true, chains: [['link_received_date', 'link_received_date']] }, { 'If-Match': etag });
    expect(codesOf(dup.body)).toEqual(['duplicate']);
    expect((await admin.api.call('put', '/settings/hlc-order-warnings', { reason: 'x1', enabled: true, chains: [], extra: 1 }, { 'If-Match': etag })).status).toBe(422);
    try {
      const on = await admin.api.call('put', '/settings/hlc-order-warnings', { reason: 'HLC team draft order (G-C6)', enabled: true, chains: cur.body.chains }, { 'If-Match': etag });
      expect(on.status).toBe(200);
      expect(on.body.version).toBe(cur.body.version + 1);
      expect(on.body.enabled).toBe(true);
      expect((await admin.api.call('put', '/settings/hlc-order-warnings', { reason: 'stale', enabled: false, chains: [] }, { 'If-Match': etag })).status).toBe(412);
      const au = await db.query(`SELECT 1 FROM audit_log WHERE action = 'hlc_order_warnings_update' AND entity_id = 'hlc.order_warnings'`);
      expect(au.rows.length).toBeGreaterThan(0);
    } finally {
      const now = await admin.api.call('get', '/settings/hlc-order-warnings');
      await admin.api.call('put', '/settings/hlc-order-warnings', { reason: 'test reset to the default', enabled: false, chains: cur.body.chains }, { 'If-Match': now.headers.etag as string });
    }
  });

  it('the order-warning readers refuse a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ['hlc_order_cfg()', "hlc_field_label('x')", 'hlc_order_warnings_json()', "hlc_order_warnings('{}'::jsonb)", 'reg_warnings(gen_random_uuid())']) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/no signed-in actor/);
      }
    } finally {
      await bare.end();
    }
  });
});
