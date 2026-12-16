import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OpsLimitsService } from '../src/ops/ops-limits.service';
import { limit, resetLimits } from '../src/common/ops-limits';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * SET-DEEP-10 (migration 1249): the webhook claim lease is the operational limit `webhooks.lease_seconds` (default 120, range 30 to 900,
 * group system); `outbound_claim` reads it through `ops_limit`. The catalogue row exists, a saved value is honoured by SQL, and a claimed
 * delivery's next attempt is pushed out by exactly the saved lease. The suite always puts the settings back and removes its rows.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const REASON = 'SET-DEEP-10 test';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ('integrations.outbound_enabled', 'true'::jsonb, now())
                  ON CONFLICT (key) DO UPDATE SET value = 'true'::jsonb, updated_at = now()`);
});
afterAll(async () => {
  await db.query(`DELETE FROM outbound_deliveries`);
  await db.query(`DELETE FROM outbound_destinations`);
  await db.query(`UPDATE settings SET value = 'false'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'integrations.outbound_enabled'`);
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ops.limits'`);
  await db.end();
  await app.close();
  resetLimits();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const readOps = () => admin.api.call('get', '/settings/ops-limits');
const putOps = (body: unknown, tag?: string) => admin.api.call('put', '/settings/ops-limits', body, tag === undefined ? {} : { 'If-Match': tag });
const reset = async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_at = now() WHERE key = 'ops.limits'`);
  await app.get(OpsLimitsService).refresh();
};
const makeDue = async (): Promise<string> => {
  const d = await q<{ id: string }>(db, `INSERT INTO outbound_destinations (id, kind, label, target, secret_enc, events) VALUES (gen_random_uuid(), 'webhook', 'lease test', 'https://example.test/hook', 'x', ARRAY['task_created']) RETURNING id`);
  const l = await q<{ id: string }>(db, `INSERT INTO outbound_deliveries (destination_id, event, notification_id, payload, next_attempt_at) VALUES ($1, 'task_created', gen_random_uuid(), '{}'::jsonb, now() - interval '1 minute') RETURNING id`, [d[0]!.id]);
  return l[0]!.id;
};
const leaseOf = async (id: string): Promise<number> => (await q<{ s: number }>(db, `SELECT round(extract(epoch FROM next_attempt_at - now()))::int AS s FROM outbound_deliveries WHERE id = $1`, [id]))[0]!.s;

describe('webhooks.lease_seconds (SET-DEEP-10, migration 1249)', () => {
  it('is in the catalogue with the old number, SQL agrees, and outbound_claim reads the limit', async () => {
    await reset();
    const r = await readOps();
    expect(r.status).toBe(200);
    const item = (r.body.items as { key: string; default: number; value: number; is_default: boolean; min: number; max: number; group: string }[]).find((i) => i.key === 'webhooks.lease_seconds');
    expect(item).toMatchObject({ default: 120, value: 120, is_default: true, min: 30, max: 900, group: 'system' });
    expect((await q<{ v: number }>(db, `SELECT ops_limit('webhooks.lease_seconds') AS v`))[0]!.v).toBe(120);
    expect(limit('webhooks.lease_seconds')).toBe(120);
    const def = await q<{ d: string }>(db, `SELECT pg_get_functiondef('public.outbound_claim(integer)'::regprocedure) AS d`);
    expect(def[0]!.d).toContain(`ops_limit('webhooks.lease_seconds')`);
  });

  it('is range-checked like every operational limit', async () => {
    await reset();
    const tag = etag(await readOps());
    expect((await putOps({ values: { 'webhooks.lease_seconds': 29 }, reason: REASON }, tag)).status).toBe(422);
    expect((await putOps({ values: { 'webhooks.lease_seconds': 901 }, reason: REASON }, tag)).status).toBe(422);
  });

  it('a claimed delivery is pushed out by the saved lease, not the old 2 minutes', async () => {
    await reset();
    const first = await makeDue();
    const claimed = await q<{ id: string; attempts: number }>(db, `SELECT id, attempts FROM outbound_claim(10)`);
    expect(claimed.map((c) => c.id)).toContain(first);
    expect(claimed.find((c) => c.id === first)!.attempts).toBe(1);
    const s0 = await leaseOf(first);
    expect(s0).toBeGreaterThan(100);
    expect(s0).toBeLessThanOrEqual(120);

    const saved = await putOps({ values: { 'webhooks.lease_seconds': 900 }, reason: REASON }, etag(await readOps()));
    expect(saved.status).toBe(200);
    expect((await q<{ v: number }>(db, `SELECT ops_limit('webhooks.lease_seconds') AS v`))[0]!.v).toBe(900);

    // the first delivery is due again in ~15 minutes now; force it due and claim again
    await db.query(`UPDATE outbound_deliveries SET next_attempt_at = now() - interval '1 minute' WHERE id = $1`, [first]);
    const again = await q<{ id: string; attempts: number }>(db, `SELECT id, attempts FROM outbound_claim(10)`);
    expect(again.find((c) => c.id === first)!.attempts).toBe(2);
    const s = await leaseOf(first);
    expect(s).toBeGreaterThan(880);
    expect(s).toBeLessThanOrEqual(900);
  });
});
