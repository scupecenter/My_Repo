import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4202 (records review 2026-12-05, G-C3 + G-C5): v_purchase_requests honours the seeded
 * counts_as_purchase_request rules keys (gecol true, hlc false with purchase_request_in procurement), and the truly
 * dead daily_plan label keys (matrix_only, l1, l2) are removed while the live master_export key stays. */
let app: NestExpressApplication;
let db: PgClient;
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

describe('rules keys wired or removed (4202)', () => {
  it('keeps the seeded G-C3 keys that now govern the view', async () => {
    const r = await db.query(
      `SELECT register_key, rules FROM register_definitions WHERE register_key = ANY (ARRAY['gecol', 'hlc']) ORDER BY register_key`,
    );
    expect(r.rows[0].rules.counts_as_purchase_request).toBe(true);
    expect(r.rows[1].rules.counts_as_purchase_request).toBe(false);
    expect(r.rows[1].rules.purchase_request_in).toBe('procurement');
  });

  it('drops the dead daily_plan label keys and keeps the live ones (G-C5)', async () => {
    const r = await db.query(`SELECT rules FROM register_definitions WHERE register_key = 'daily_plan'`);
    expect(r.rows[0].rules.matrix_only).toBeUndefined();
    expect(r.rows[0].rules.l1).toBeUndefined();
    expect(r.rows[0].rules.l2).toBeUndefined();
    expect(r.rows[0].rules.master_export).toBe(false);
  });

  it('view definition consults counts_as_purchase_request for the gecol and hlc branches', async () => {
    const v = await db.query(`SELECT pg_get_viewdef('v_purchase_requests'::regclass) AS def`);
    expect(v.rows[0].def).toContain('counts_as_purchase_request');
  });
});
