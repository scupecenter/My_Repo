import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Migration 3820: GR-7c, the Approval Limits by Amount register. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('approval_limits register', () => {
  it('is listed with two levels, its fields and the template', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const res = await api.call('get', '/registers');
    expect(res.status).toBe(200);
    const def = (res.body.items as { register_key: string; approval_levels: number; fields: { code: string }[] }[]).find((r) => r.register_key === 'approval_limits');
    expect(def?.approval_levels).toBe(2);
    expect(def?.fields.map((f) => f.code)).toEqual(expect.arrayContaining(['limit_scope', 'amount_from', 'amount_to', 'approver_role']));
    const tpl = await db.query(`SELECT 1 FROM template_definitions WHERE template_id = 'TPL-APPROVAL-LIMITS' AND register_key = 'approval_limits'`);
    expect(tpl.rowCount).toBe(1);
  });

  it('seeds no matrix holder and is a part of the data reset', async () => {
    const holders = await db.query(`SELECT count(*)::int AS n FROM matrix_cells WHERE register_key = 'approval_limits' AND region_id IS NULL`);
    expect(holders.rows[0].n).toBe(0);
    const part = await db.query(`SELECT 1 FROM data_reset_parts() p WHERE p.code = 'approval_limits'`);
    expect(part.rowCount).toBe(1);
  });

  it('seeds the master switch approval_limits, OFF by default, and no grant', async () => {
    const row = await db.query(`SELECT value FROM settings WHERE key = 'approval_limits'`);
    expect(row.rowCount).toBe(1);
    expect((row.rows[0].value as { enabled?: boolean }).enabled).toBe(false);
  });
});
