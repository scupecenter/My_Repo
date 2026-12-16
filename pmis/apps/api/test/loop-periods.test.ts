import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startLoop } from '../src/common/loop';
import { OpsLimitsService } from '../src/ops/ops-limits.service';
import { limit, resetLimits } from '../src/common/ops-limits';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * SET-DEEP-4 (migration 1250): the background loop periods are operational limits, read at every arm of startLoop. The unit part checks the
 * loop itself (period re-read on every arm, clamped to one second, stop ends it, a throwing tick still re-arms); the API part checks the ten
 * catalogue rows and that a saved value reaches SQL and the cache. The suite always puts the setting back to "all defaults".
 */
describe('startLoop (SET-DEEP-4)', () => {
  it('reads the period at every arm, so a changed limit applies on the next tick', () => {
    vi.useFakeTimers();
    try {
      let ms = 5_000;
      let ticks = 0;
      const h = startLoop(() => ms, () => { ticks += 1; });
      vi.advanceTimersByTime(5_000);
      expect(ticks).toBe(1); // armed with 5s at start
      ms = 10_000; // read at the next arm, which happens when the next tick fires
      vi.advanceTimersByTime(5_000);
      expect(ticks).toBe(2); // this tick was already armed with 5s; it re-arms with 10s
      vi.advanceTimersByTime(9_999);
      expect(ticks).toBe(2);
      vi.advanceTimersByTime(1);
      expect(ticks).toBe(3);
      ms = 1_000; // applies from the arm made by the next tick
      vi.advanceTimersByTime(10_000);
      expect(ticks).toBe(4);
      vi.advanceTimersByTime(3_000);
      expect(ticks).toBe(7);
      h.stop();
      vi.advanceTimersByTime(10_000);
      expect(ticks).toBe(7);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clamps a bad stored value to one second and re-arms even when the tick throws', () => {
    vi.useFakeTimers();
    try {
      let ticks = 0;
      const h = startLoop(() => 5, () => { ticks += 1; throw new Error('boom'); });
      vi.advanceTimersByTime(999);
      expect(ticks).toBe(0);
      expect(() => vi.advanceTimersByTime(1)).toThrow('boom'); // the throw reaches the timer, the finally still re-arms
      expect(ticks).toBe(1);
      expect(() => vi.advanceTimersByTime(1_000)).toThrow('boom');
      expect(ticks).toBe(2);
      h.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const REASON = 'SET-DEEP-4 test';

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
const reset = async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_at = now() WHERE key = 'ops.limits'`);
  await app.get(OpsLimitsService).refresh();
};

const CATALOGUE: Record<string, { def: number; min: number; max: number }> = {
  'jobs.text_index_seconds': { def: 300, min: 60, max: 3600 },
  'jobs.export_schedules_seconds': { def: 3600, min: 300, max: 86400 },
  'jobs.outbound_seconds': { def: 30, min: 10, max: 600 },
  'jobs.notify_policy_seconds': { def: 3600, min: 300, max: 86400 },
  'jobs.alerts_seconds': { def: 300, min: 60, max: 3600 },
  'jobs.purge_seconds': { def: 86400, min: 3600, max: 604800 },
  'jobs.backup_check_seconds': { def: 21600, min: 3600, max: 172800 },
  'jobs.mail_seconds': { def: 60, min: 15, max: 600 },
  'jobs.push_seconds': { def: 30, min: 10, max: 600 },
  'jobs.import_resume_seconds': { def: 120, min: 30, max: 3600 },
};

describe('loop period limits (SET-DEEP-4, migration 1250)', () => {
  it('the ten periods are in the catalogue with the old numbers, and SQL agrees', async () => {
    await reset();
    const r = await readOps();
    expect(r.status).toBe(200);
    const byKey = Object.fromEntries((r.body.items as { key: string; default: number; value: number; is_default: boolean; min: number; max: number; group: string }[]).map((i) => [i.key, i]));
    for (const [k, v] of Object.entries(CATALOGUE)) {
      expect(byKey[k], k).toMatchObject({ default: v.def, value: v.def, is_default: true, min: v.min, max: v.max, group: 'system' });
      expect((await q<{ v: number }>(db, `SELECT ops_limit('${k}') AS v`))[0]!.v, k).toBe(v.def);
    }
  });

  it('is range-checked and a saved value reaches SQL and the cache', async () => {
    await reset();
    const tag = etag(await readOps());
    expect((await putOps({ values: { 'jobs.outbound_seconds': 9 }, reason: REASON }, tag)).status).toBe(422);
    expect((await putOps({ values: { 'jobs.mail_seconds': 601 }, reason: REASON }, tag)).status).toBe(422);
    const saved = await putOps({ values: { 'jobs.outbound_seconds': 45 }, reason: REASON }, tag);
    expect(saved.status).toBe(200);
    expect((await q<{ v: number }>(db, `SELECT ops_limit('jobs.outbound_seconds') AS v`))[0]!.v).toBe(45);
    await app.get(OpsLimitsService).refresh();
    expect(limit('jobs.outbound_seconds')).toBe(45);
  });
});
