import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MOBILE_PERF_DEFAULTS, MobileRequestCoordinator, classifyConnection, debounce,
  effectiveDebounceMs, imageLoading, measureRequest, perfReport, pickImageWidth,
  resolveMobilePerfSettings, simulateSlowRequest, simulatedLatencyMs, skeletonHeightPx,
} from './perf.js';
import { syncActions, type ConnectMobileAction, type SyncStore } from './sync.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('perf settings: unsafe input resolves to safe defaults, ranges clamp', () => {
  const s = resolveMobilePerfSettings({ searchDebounceMs: -5, skeletonRows: 999, imageWidths: [640, 160, 160, 0], photoQuality: 10 });
  assert.equal(s.searchDebounceMs, 0);
  assert.equal(s.skeletonRows, 20);
  assert.deepEqual(s.imageWidths, [160, 640]);
  assert.equal(s.photoQuality, 50);
  assert.equal(resolveMobilePerfSettings(null).searchDebounceMs, MOBILE_PERF_DEFAULTS.searchDebounceMs);
  assert.equal(resolveMobilePerfSettings({ dedupeConcurrent: false }).dedupeConcurrent, false);
});

test('dedupe: identical concurrent reads share one request; forgotten on settle (not a cache)', async () => {
  const c = new MobileRequestCoordinator();
  let calls = 0;
  const work = async () => { const mine = ++calls; await sleep(20); return mine; };
  const [a, b] = await Promise.all([c.run('inbox', work), c.run('inbox', work)]);
  assert.equal(calls, 1);
  assert.equal(a, b);
  assert.equal(c.inFlightCount, 0);
  await c.run('inbox', work); // next read goes to the network again
  assert.equal(calls, 2);
  const [x, y] = await Promise.all([c.run('a', work), c.run('b', work)]);
  assert.notEqual(x, y); // different keys never share
});

test('search channel: a newer request aborts the older and its answer is never delivered', async () => {
  const c = new MobileRequestCoordinator();
  const seen: string[] = [];
  const slow = c.runLatest('search', (signal) => simulateSlowRequest('slow3g', 50, 'old', signal, 0.05))
    .then((v) => seen.push(v), (e: Error) => seen.push(e.name));
  const fast = c.runLatest('search', (signal) => simulateSlowRequest('slow4g', 5, 'new', signal, 0.05))
    .then((v) => seen.push(v));
  await Promise.all([slow, fast]);
  assert.deepEqual(seen.sort(), ['AbortError', 'new']);
  // Even a work function that ignores the signal cannot deliver a stale answer.
  const c2 = new MobileRequestCoordinator();
  const stale = c2.runLatest('filter', async () => { await sleep(30); return 'stale'; })
    .then((v) => v, (e: Error) => e.name);
  const fresh = c2.runLatest('filter', async () => 'fresh');
  assert.equal(await fresh, 'fresh');
  assert.equal(await stale, 'AbortError');
});

test('debounce: only the last typing value is delivered; cancel drops it', async () => {
  const delivered: string[] = [];
  const d = debounce((v: string) => delivered.push(v), 25);
  d.call('s'); d.call('si'); d.call('site');
  assert.equal(d.pending(), true);
  await sleep(50);
  assert.deepEqual(delivered, ['site']);
  d.call('x'); d.cancel();
  await sleep(40);
  assert.deepEqual(delivered, ['site']);
  d.call('flush-me'); d.flush();
  assert.deepEqual(delivered, ['site', 'flush-me']);
});

test('skeleton: fixed reserved height for list and cards', () => {
  const s = MOBILE_PERF_DEFAULTS;
  assert.equal(skeletonHeightPx(s, 'list'), 5 * 56 + 4 * 8);
  assert.equal(skeletonHeightPx(s, 'list', 3), 3 * 56 + 2 * 8);
  assert.equal(skeletonHeightPx(s, 'cards'), 4 * 96 + 3 * 8);
  assert.equal(skeletonHeightPx(s, 'list', 0), 56); // never collapses to zero
});

test('images: smallest sufficient variant; slow network drops the DPR boost; lazy unless critical', () => {
  const s = MOBILE_PERF_DEFAULTS;
  assert.equal(pickImageWidth(s, 150, 2), 320);
  assert.equal(pickImageWidth(s, 150, 2, 'slow'), 160);
  assert.equal(pickImageWidth(s, 400, 3), 1280);
  assert.equal(pickImageWidth(s, 5000, 3), 1280); // capped at the largest variant
  assert.deepEqual(imageLoading(false), { loading: 'lazy', decoding: 'async', fetchPriority: 'auto' });
  assert.equal(imageLoading(true).loading, 'eager');
});

test('connection classification and slow-network debounce', () => {
  assert.equal(classifyConnection({ online: false }), 'offline');
  assert.equal(classifyConnection({ effectiveType: '3g' }), 'slow');
  assert.equal(classifyConnection({ saveData: true, effectiveType: '4g' }), 'slow');
  assert.equal(classifyConnection({ effectiveType: '4g', downlinkMbps: 20 }), 'fast');
  assert.equal(classifyConnection(null), 'normal');
  const s = MOBILE_PERF_DEFAULTS;
  assert.equal(effectiveDebounceMs(s, 'search', 'normal'), 300);
  assert.equal(effectiveDebounceMs(s, 'search', 'slow'), 550);
  assert.equal(effectiveDebounceMs(s, 'filter', 'slow'), 600);
});

test('measurement: percentiles, warn-first budget, failure still sampled', async () => {
  const s = MOBILE_PERF_DEFAULTS;
  const report = perfReport(s, [100, 200, 300, 400, 5000]);
  assert.equal(report.p50Ms, 300);
  assert.equal(report.overBudget, false);
  assert.equal(perfReport(s, [3000, 3200, 3400, 3600]).overBudget, true);
  assert.equal(perfReport(s, []).p75Ms, null);
  const samples: Array<[number, boolean]> = [];
  let t = 0;
  await measureRequest(async () => { t = 120; return 1; }, (ms, ok) => samples.push([ms, ok]), () => t);
  await assert.rejects(measureRequest(async () => { t = 200; throw new Error('x'); }, (ms, ok) => samples.push([ms, ok]), () => t));
  assert.deepEqual(samples, [[120, true], [80, false]]);
});

test('slow-network simulation: 3G latency exceeds 4G and abort is honoured', async () => {
  assert.ok(simulatedLatencyMs('slow3g', 100) > simulatedLatencyMs('slow4g', 100));
  const controller = new AbortController();
  const p = simulateSlowRequest('slow3g', 100, 'v', controller.signal, 0.05);
  controller.abort();
  await assert.rejects(p, (e: Error) => e.name === 'AbortError');
  assert.equal(await simulateSlowRequest('slow4g', 10, 'ok', undefined, 0.01), 'ok');
});

test('sync: concurrent sync runs over one store share one pass (no duplicate sends)', async () => {
  const action: ConnectMobileAction = {
    id: 'a1', kind: 'note', groupId: 'g1', label: 'n', createdAt: '2026-12-13T00:00:00Z', state: 'waiting', tries: 0,
  };
  let rows = [action];
  const store: SyncStore = {
    list: async () => rows,
    put: async (a) => { rows = rows.map((r) => (r.id === a.id ? a : r)); },
  };
  let sends = 0;
  const send = async () => { sends++; await sleep(20); return { kind: 'ok' } as const; };
  const [r1, r2] = await Promise.all([syncActions(store, send), syncActions(store, send)]);
  assert.equal(sends, 1);
  assert.equal(r1, r2);
  assert.equal(rows[0]!.state, 'done');
  // A later run is a fresh pass (the guard is not a cache).
  const r3 = await syncActions(store, send);
  assert.equal(r3.sent, 0);
});

test('platform contract boundaries: settings clamps and fallbacks', () => {
  const s = resolveMobilePerfSettings({
    searchDebounceMs: 99999, filterDebounceMs: Number.NaN, skeletonCards: 0,
    imageWidths: [], photoMaxEdgePx: 10, requestBudgetP75Ms: 1,
  });
  assert.equal(s.searchDebounceMs, 2000);
  assert.equal(s.filterDebounceMs, MOBILE_PERF_DEFAULTS.filterDebounceMs);
  assert.equal(s.skeletonCards, 1);
  assert.deepEqual(s.imageWidths, MOBILE_PERF_DEFAULTS.imageWidths);
  assert.equal(s.photoMaxEdgePx, 640);
  assert.equal(s.requestBudgetP75Ms, 250);
  assert.deepEqual(resolveMobilePerfSettings(undefined), MOBILE_PERF_DEFAULTS);
});

test('platform contract boundaries: skeleton, connection, debounce, images', () => {
  const s = MOBILE_PERF_DEFAULTS;
  assert.equal(skeletonHeightPx(s, 'cards', 1), 96);
  assert.equal(skeletonHeightPx(s, 'cards', -3), 96);
  assert.equal(classifyConnection({ online: false, saveData: true }), 'offline');
  assert.equal(classifyConnection({ effectiveType: '2g' }), 'slow');
  assert.equal(classifyConnection({ effectiveType: '4g', downlinkMbps: 1 }), 'slow');
  assert.equal(classifyConnection({ effectiveType: '4g', rttMs: 900 }), 'slow');
  assert.equal(classifyConnection({ effectiveType: '4g', downlinkMbps: 5 }), 'normal');
  assert.equal(classifyConnection({}), 'normal');
  assert.equal(effectiveDebounceMs(s, 'search', 'offline'), 550);
  assert.equal(effectiveDebounceMs(s, 'filter', 'fast'), 350);
  assert.equal(pickImageWidth(s, 160, 1), 160); // exact fit
  assert.equal(pickImageWidth(s, 150, 2, 'offline'), 160); // DPR boost dropped offline
  assert.equal(pickImageWidth(s, 0, 1), 160); // never below the smallest variant
  assert.deepEqual(imageLoading(true), { loading: 'eager', decoding: 'sync', fetchPriority: 'high' });
});

test('platform contract boundaries: perf report and measurement', async () => {
  const s = MOBILE_PERF_DEFAULTS;
  const empty = perfReport(s, []);
  assert.deepEqual(empty, {
    samples: 0, p50Ms: null, p75Ms: null, p95Ms: null,
    budgetP75Ms: s.requestBudgetP75Ms, overBudget: false,
  });
  const atBudget = perfReport(s, [s.requestBudgetP75Ms]);
  assert.equal(atBudget.p75Ms, s.requestBudgetP75Ms);
  assert.equal(atBudget.overBudget, false); // warn only above the budget
  const report = perfReport(s, [5000, 100, 300, 200, 400]);
  assert.equal(report.p95Ms, 5000);
  assert.equal(report.samples, 5);
  const samples: Array<[number, boolean]> = [];
  let t = 100;
  const value = await measureRequest(async () => { t = 40; return 'ok'; },
    (ms, ok) => samples.push([ms, ok]), () => t);
  assert.equal(value, 'ok');
  assert.deepEqual(samples, [[0, true]]); // a backwards clock never yields a negative sample
});
