import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLEARING, DashboardCacheService } from '../src/dashboard/dashboard-cache.service';
import { startApp, superDb } from './helpers';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * The /dashboard figures cache (Master item 249): OFF by default, so reads are live; an admin turns it on from
 * Settings (the typed registry key dashboard.cache_ttl_seconds, 0-300 s, audited) and only then is it the short
 * scope-keyed single-flight cache cleared by configuration/execution writes. No environment switch is read.
 * The checks that matter: live by default, the declared key and its validation, an entry never serves another
 * scope, the rights check runs before the cache on every request, a configuration write clears it at once, the
 * TTL ends an entry, a clear during a load keeps that load out of the cache, and 100 callers of one key run
 * the function once.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let reg1: Actor;
let reg2: Actor;
let none: Actor;
let site1: Awaited<ReturnType<typeof makeSite>>;
const G = [['dashboard', 'view'], ['issues', 'view'], ['sites', 'view']] as [string, string][];

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  site1 = await makeSite(db, 1);
  await makeSite(db, 2);
  admin = await plainAdmin(app, db);
  reg1 = await actor(app, db, { regions: [1], grants: G });
  reg2 = await actor(app, db, { regions: [2], grants: G });
  none = await actor(app, db, { regions: [1], grants: [['sites', 'view']] });
});
afterAll(async () => {
  await setCache(0); // leave the setting at its live default
  await db.end();
  await app.close();
});

/** The one audited write door, as the settings screen saves it. */
const setCache = async (seconds: number) => {
  const r = await admin.api.call('put', '/settings/engine/value',
    { key: 'dashboard.cache_ttl_seconds', scope: 'global', value: seconds, reason: 'Dashboard cache test' });
  expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200);
};

const get = async (a: Actor) => {
  const res = await a.api.call('get', '/dashboard');
  expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
  return res.body;
};

describe('GET /dashboard live by default (item 249)', () => {
  it('the key is declared typed, off by default, and reads are live until an admin turns it on', async () => {
    const reg = await admin.api.call('get', '/settings/registry');
    expect(reg.status).toBe(200);
    const item = reg.body.items.find((i: { key: string }) => i.key === 'dashboard.cache_ttl_seconds');
    expect(item).toMatchObject({ kind: 'int', default: 0, current_value: 0, validation: { min: 0, max: 300 } });
    expect(item.editor.label_en).toBeTruthy();
    expect(item.editor.label_ar).toBeTruthy();
    const a1 = await get(reg1);
    await new Promise((ok) => setTimeout(ok, 5));
    const a2 = await get(reg1);
    expect(a2.meta.as_of).not.toBe(a1.meta.as_of); // recomputed: no cache while off
  });

  it('the write door refuses a TTL outside the declared 0..300 seconds', async () => {
    for (const value of [-1, 301, 1.5]) {
      const r = await admin.api.call('put', '/settings/engine/value',
        { key: 'dashboard.cache_ttl_seconds', scope: 'global', value, reason: 'Dashboard cache test' });
      expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(422);
    }
  });
});

describe('GET /dashboard cache (admin turned it on)', () => {
  beforeAll(async () => { await setCache(30); });
  afterAll(async () => { await setCache(0); });

  it('serves a repeat from the cache with the time the figures were read, and never lets one scope see another', async () => {
    const a1 = await get(reg1);
    const a2 = await get(reg1);
    expect(a2.meta.as_of).toBe(a1.meta.as_of); // the second answer is the first one's figures
    const b = await get(reg2);
    const all = await get(admin);
    expect(a1.regions.items.map((r: { region_id: number }) => r.region_id)).toEqual([1]);
    expect(b.regions.items.map((r: { region_id: number }) => r.region_id)).toEqual([2]);
    expect(b.meta.scope_regions).toEqual([2]);
    expect(all.regions.items.length).toBeGreaterThan(1);
    // asked again in the other order: each still sees only its own regions
    expect((await get(reg1)).regions.items.map((r: { region_id: number }) => r.region_id)).toEqual([1]);
    expect((await get(reg2)).regions.items.map((r: { region_id: number }) => r.region_id)).toEqual([2]);
  });

  it('checks the right on every request: a caller without the dashboard right gets 403 although the same regions are cached', async () => {
    await get(reg1);
    expect((await none.api.call('get', '/dashboard')).status).toBe(403);
  });

  it('a configuration write clears the cache at once', async () => {
    const before = await get(reg1);
    expect((await get(reg1)).meta.as_of).toBe(before.meta.as_of);
    const put = await admin.api.call('put', '/dashboard/pipeline-variant', { variant: before.meta.pipeline_variant === 'A' ? 'B' : 'A', reason: 'Cache test' });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const after = await get(reg1);
    expect(after.meta.as_of).not.toBe(before.meta.as_of); // recomputed
    await admin.api.call('put', '/dashboard/pipeline-variant', { variant: before.meta.pipeline_variant, reason: 'Cache test back' });
  });

  it('an execution write clears the cache at once, so the next read returns the live figure (PMO item 8)', async () => {
    const tid = await makeTask(db, site1, 'A1', 'open');
    const editor = await actor(app, db, { level: 'entry', grants: [['sites', 'view'], ['sites', 'edit']], regions: [1], modules: null });
    const before = await get(reg1);
    expect((await get(reg1)).meta.as_of).toBe(before.meta.as_of); // served from the cache
    const write = await editor.api.call('post', `/tasks/${tid}/checklist`, { label: 'Earthing checked' });
    expect(write.status, JSON.stringify(write.body).slice(0, 300)).toBe(201);
    const after = await get(reg1);
    expect(after.meta.as_of).not.toBe(before.meta.as_of); // recomputed after the execution write, not after the TTL
  });
});

describe('DashboardCacheService', () => {
  const make = (ttlMs: number) => {
    const c = new DashboardCacheService();
    return {
      getOrLoad: (key: string, load: () => Promise<Record<string, unknown>>) => c.getOrLoad(key, ttlMs, load),
      clear: () => c.clear(),
      size: () => c.size(),
    };
  };
  const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

  it('ends an entry after the TTL and gives every caller its own copy', async () => {
    const c = make(60);
    let n = 0;
    const load = async () => ({ n: ++n, list: [1, 2] });
    const first = await c.getOrLoad('k', load);
    (first.value.list as number[]).push(99); // a caller changing its copy does not change the cached one
    expect((await c.getOrLoad('k', load)).value).toEqual({ n: 1, list: [1, 2] });
    await sleep(90);
    expect((await c.getOrLoad('k', load)).value.n).toBe(2);
  });

  it('carries Decimal figures as numbers, instance or stripped {d, e, s} shape alike (PMO item 8)', async () => {
    const c = make(5000);
    const load = async () => ({
      progress_pct: { d: [123, 4560000], e: 2, s: 1 },
      spi: { d: [85], e: -1, s: 1 },
      planned_pct: { d: [0], e: 0, s: 1, toNumber: () => 0 },
      nested: [{ progress_pct: { d: [5], e: 1, s: -1 } }],
    });
    const first = await c.getOrLoad('figures', load);
    expect(first.value).toEqual({
      progress_pct: 123.456, spi: 0.85, planned_pct: 0, nested: [{ progress_pct: -50 }],
    });
    expect((await c.getOrLoad('figures', load)).value).toEqual(first.value);
  });

  it('runs one load for many concurrent callers of the same key, and one per key', async () => {
    const c = make(5000);
    let n = 0;
    const load = async () => { await sleep(30); return { n: ++n }; };
    const rs = await Promise.all(Array.from({ length: 100 }, () => c.getOrLoad('same', load)));
    expect(new Set(rs.map((r) => r.value.n)).size).toBe(1);
    expect(n).toBe(1);
    await Promise.all([c.getOrLoad('a', load), c.getOrLoad('b', load)]);
    expect(n).toBe(3);
  });

  it('a clear while a load runs keeps that load out of the cache; clear empties it; 0 turns it off; at most 200 entries', async () => {
    const c = make(5000);
    let n = 0;
    const slow = async () => { await sleep(40); return { n: ++n }; };
    const p = c.getOrLoad('k', slow);
    c.clear();
    expect((await p).value.n).toBe(1); // the waiting caller still gets its answer
    expect((await c.getOrLoad('k', slow)).value.n).toBe(2); // but it was not stored
    c.clear();
    expect(c.size()).toBe(0);
    const off = make(0);
    let m = 0;
    expect((await off.getOrLoad('k', async () => ({ m: ++m }))).value.m).toBe(1);
    expect((await off.getOrLoad('k', async () => ({ m: ++m }))).value.m).toBe(2);
    const big = make(5000);
    for (let i = 0; i < 230; i++) await big.getOrLoad(`k${i}`, async () => ({ i }));
    expect(big.size()).toBe(200);
  });
});

describe('DashboardCacheInvalidator CLEARING pattern', () => {
  it('matches the actual portfolio write paths', () => {
    expect(CLEARING.test('/api/v1/project-portfolios')).toBe(true);
    expect(CLEARING.test('/api/v1/project-portfolios/assign')).toBe(true);
    expect(CLEARING.test('/api/v1/project-portfolios?x=1')).toBe(true);
  });

  it('matches the execution write paths, so live execution returns to the dashboard and the rollup (PMO item 8)', () => {
    expect(CLEARING.test('/api/v1/tasks/123/approve')).toBe(true);
    expect(CLEARING.test('/api/v1/tasks/123/delay-periods')).toBe(true);
    expect(CLEARING.test('/api/v1/sites/123')).toBe(true);
    expect(CLEARING.test('/api/v1/sites')).toBe(true);
  });

  it('does not match unrelated paths', () => {
    expect(CLEARING.test('/api/v1/portfolios')).toBe(false);
    expect(CLEARING.test('/api/v1/portfolios/assign')).toBe(false);
    expect(CLEARING.test('/api/v1/project-portfolios-extra')).toBe(false);
    expect(CLEARING.test('/api/v1/projects')).toBe(false);
    expect(CLEARING.test('/api/v1/tasks-extra/123')).toBe(false);
    expect(CLEARING.test('/api/v1/sites-extra')).toBe(false);
  });
});
