import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * Affected-preview of the GECOL order warnings (migration 3823, SL-7 rollout). Read-only, with the right of the save: the counts are consistent
 * (warn_after = warn_now + newly_warned - cleared, never more than the records read), a config that enables the rule flags the record whose dates
 * are out of order, "off" warns nothing, and a bad config is 422.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const post = (body: unknown) => admin.api.call('post', '/settings/impact-preview', body);

describe('GECOL order warnings impact preview (3823)', () => {
  it('counts the records whose warnings change under a proposed config', async () => {
    // one GECOL record whose dates break the proposed chain order and the billing rule
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'gecol', true, true, 'entry', 1, 3, 0, $1, $2::jsonb)`,
      [admin.user.id, JSON.stringify({ order_date: '2026-02-01', delivery_date: '2026-01-01', billing_conversion_date: '2025-12-01' })],
    );
    const r = await post({ key: 'gecol.order_warnings', body: { enabled: true, chains: [['order_date', 'delivery_date']], billing_after: 'order_date' } });
    expect(r.status).toBe(200);
    const b = r.body as { records: number; warn_now: number; warn_after: number; newly_warned: number; cleared: number; samples: { before: number; after: number }[] };
    expect(b).toMatchObject({ key: 'gecol.order_warnings', proposed: { enabled: true, billing_after: 'order_date' } });
    expect(b.warn_after).toBe(b.warn_now + b.newly_warned - b.cleared);
    expect(b.warn_after).toBeLessThanOrEqual(b.records);
    expect(b.newly_warned).toBeGreaterThanOrEqual(1);
    expect(b.samples.length).toBeLessThanOrEqual(10);
    expect(b.samples.some((s) => s.after > s.before)).toBe(true);
    const off = await post({ key: 'gecol.order_warnings', body: { enabled: false, chains: [['order_date', 'delivery_date']], billing_after: null } });
    expect((off.body as { warn_after: number }).warn_after).toBe(0);
  });

  it('refuses a bad config with 422', async () => {
    const r = await post({ key: 'gecol.order_warnings', body: { enabled: true, chains: [['order_date']], billing_after: null } });
    expect(r.status).toBe(422);
  });
});
