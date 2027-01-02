import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Migration 3830: N-094, the SMS and calendar connector registers. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('sms_connectors and calendar_connectors registers', () => {
  it('are listed with two levels, their fields and the templates', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const items = res.body.items as { register_key: string; approval_levels: number; fields: { code: string }[] }[];
    const sms = items.find((r) => r.register_key === 'sms_connectors');
    expect(sms?.approval_levels).toBe(2);
    expect(sms?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['provider', 'display_name', 'endpoint_url', 'sender_id', 'auth_env', 'enabled']));
    const cal = items.find((r) => r.register_key === 'calendar_connectors');
    expect(cal?.approval_levels).toBe(2);
    expect(cal?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['provider', 'account_email', 'calendar_id', 'direction', 'content', 'auth_env', 'enabled']));
    const tpls = await db.query(`SELECT template_id FROM template_definitions WHERE template_id IN ('TPL-SMS-CONNECTORS', 'TPL-CAL-CONNECTORS')`);
    expect(tpls.rowCount).toBe(2);
  });

  it('seeds L1/L2 matrix holders (999671 item 65) and both are parts of the data reset', async () => {
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key IN ('sms_connectors', 'calendar_connectors') AND region_id IS NULL`);
    expect(holders.rows[0].n).toBe(4);
    const parts = await db.query(`SELECT p.code FROM data_reset_parts() p WHERE p.code IN ('sms_connectors', 'calendar_connectors')`);
    expect(parts.rowCount).toBe(2);
  });

  it('the dead master switches connector_sms and connector_calendar are retired (999600, SET-12)', async () => {
    const rows = await db.query(`SELECT key FROM settings WHERE key IN ('connector_sms', 'connector_calendar')`);
    expect(rows.rowCount).toBe(0);
    const reg = await db.query(`SELECT key FROM settings_registry WHERE key IN ('connector_sms', 'connector_calendar')`);
    expect(reg.rowCount).toBe(0);
  });
});
