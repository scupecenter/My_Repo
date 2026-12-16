import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OpsLimitsService } from '../src/ops/ops-limits.service';
import { limit, resetLimits } from '../src/common/ops-limits';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * SET-DEEP-5 (migration 1247): the transaction timeouts are operational limits. The six catalogue rows exist with the numbers the code used before,
 * a saved value is honoured by SQL (`ops_limit`) and the process cache, and a key that is left out goes back to its default.
 * The suite always puts the setting back to "all defaults".
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const REASON = 'SET-DEEP-5 test';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ops.limits'`);
  await db.end();
  await app.close();
  resetLimits();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const readOps = () => admin.api.call('get', '/settings/ops-limits');
const putOps = (body: unknown, tag?: string) => admin.api.call('put', '/settings/ops-limits', body, tag === undefined ? {} : { 'If-Match': tag });
const audits = () => q<{ before: unknown; after: unknown; reason: string }>(db, `SELECT before, after, reason FROM audit_log WHERE action = 'ops_limits_update' AND entity_id = 'ops.limits' ORDER BY id`);
const reset = async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_at = now() WHERE key = 'ops.limits'`);
  await app.get(OpsLimitsService).refresh();
};

const CATALOGUE: Record<string, { def: number; min: number; max: number; group: string }> = {
  'tx.query_seconds': { def: 30, min: 5, max: 300, group: 'system' },
  'tx.jobs_seconds': { def: 60, min: 10, max: 600, group: 'system' },
  'tx.snapshot_seconds': { def: 120, min: 30, max: 1800, group: 'system' },
  'tx.heavy_seconds': { def: 300, min: 60, max: 3600, group: 'system' },
  'tx.data_reset_seconds': { def: 3600, min: 300, max: 21600, group: 'system' },
  'exports.tx_seconds': { def: 600, min: 120, max: 7200, group: 'exports' },
};

describe('transaction timeouts (SET-DEEP-5, migration 1247)', () => {
  it('the six timeouts are in the catalogue with the numbers the code used before, and SQL agrees', async () => {
    await reset();
    const r = await readOps();
    expect(r.status).toBe(200);
    const byKey = Object.fromEntries((r.body.items as { key: string; default: number; value: number; is_default: boolean; min: number; max: number; group: string }[]).map((i) => [i.key, i]));
    for (const [k, v] of Object.entries(CATALOGUE)) {
      expect(byKey[k], k).toMatchObject({ default: v.def, value: v.def, is_default: true, min: v.min, max: v.max, group: v.group });
      expect((await q<{ v: number }>(db, `SELECT ops_limit('${k}') AS v`))[0]!.v, k).toBe(v.def);
      expect(limit(k as keyof typeof CATALOGUE & Parameters<typeof limit>[0]), k).toBe(v.def);
    }
  });

  it('is range-checked like every operational limit', async () => {
    await reset();
    const tag = etag(await readOps());
    expect((await putOps({ values: { 'tx.query_seconds': 4 }, reason: REASON }, tag)).status).toBe(422);
    expect((await putOps({ values: { 'tx.query_seconds': 301 }, reason: REASON }, tag)).status).toBe(422);
    expect((await putOps({ values: { 'exports.tx_seconds': 119 }, reason: REASON }, tag)).status).toBe(422);
    expect((await putOps({ values: { 'tx.data_reset_seconds': 21601 }, reason: REASON }, tag)).status).toBe(422);
    expect((await putOps({ values: { 'tx.jobs_seconds': 60.5 }, reason: REASON }, tag)).status).toBe(422);
    // scoped by reason: other suites write ops_limits_update rows to the shared database
    expect((await audits()).filter((a) => a.reason === REASON)).toHaveLength(0);
  });

  it('a saved value reaches SQL, the cache and the audit; a key that is left out goes back to its default', async () => {
    await reset();
    const r = await putOps({ values: { 'tx.query_seconds': 10, 'exports.tx_seconds': 900 }, reason: REASON }, etag(await readOps()));
    expect(r.status).toBe(200);
    const items = Object.fromEntries((r.body.items as { key: string; value: number; is_default: boolean }[]).map((i) => [i.key, i]));
    expect(items['tx.query_seconds']).toMatchObject({ value: 10, is_default: false });
    expect(items['tx.jobs_seconds']).toMatchObject({ value: 60, is_default: true });
    expect((await q<{ a: number; b: number }>(db, `SELECT ops_limit('tx.query_seconds') AS a, ops_limit('exports.tx_seconds') AS b`))[0]).toEqual({ a: 10, b: 900 });
    await app.get(OpsLimitsService).refresh();
    expect(limit('tx.query_seconds')).toBe(10);
    expect(limit('exports.tx_seconds')).toBe(900);
    const a = await audits();
    expect(a.at(-1)).toMatchObject({ after: { 'tx.query_seconds': 10, 'exports.tx_seconds': 900 }, reason: REASON });

    const back = await putOps({ values: { 'tx.query_seconds': 10 }, reason: REASON }, etag(await readOps()));
    expect(back.status).toBe(200);
    expect((await q<{ v: number }>(db, `SELECT ops_limit('exports.tx_seconds') AS v`))[0]!.v).toBe(600);
  });
});
