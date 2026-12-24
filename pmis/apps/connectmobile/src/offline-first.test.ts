import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EncryptedOfflineStore, generateDeviceKey, memoryBackend } from './offline-store.js';
import {
  applyRemoteWipeIfRequested,
  deltaSync,
  enqueueDailyPlanSite,
  enqueueRegisterCreate,
  enqueueRegisterEdit,
  replayOfflineOps,
  syncStatusSummary,
  type OfflineOp,
  type OfflineTransport,
} from './offline-first.js';
import { DEFAULT_CONNECT_MOBILE_SETTINGS, type ConnectMobileSettings } from './settings.js';

const settings = (): ConnectMobileSettings => ({
  ...structuredClone(DEFAULT_CONNECT_MOBILE_SETTINGS),
  enabled: true,
});

async function makeStore() {
  const backend = memoryBackend();
  const key = await generateDeviceKey();
  return { backend, store: new EncryptedOfflineStore(backend, { key: async () => key }, settings) };
}

/**
 * A faithful fake of the 999655 server doors: ledger dedupe on client_op_id,
 * version conflict -> conflict (review task, no write), delta cursor, wipe flag.
 */
function fakeServer() {
  const ledger = new Map<string, Record<string, unknown>>();
  const applied: OfflineOp[] = [];
  const reviews: string[] = [];
  const serverVersions = new Map<string, number>([['quality:rec-1', 3]]);
  let wipe = false;
  let online = true;
  const transport: OfflineTransport = {
    async post(path, body) {
      if (!online) throw Object.assign(new Error('offline'), { status: 0 });
      if (path.endsWith('/wipe-ack')) { wipe = false; return { wipe_acked: true }; }
      assert.equal(path, '/connect-mobile/offline/replay');
      const { ops } = body as { ops: OfflineOp[] };
      const items = ops.map((op) => {
        const seen = ledger.get(op.client_op_id);
        if (seen) return { ...seen, replayed: true };
        let item: Record<string, unknown>;
        if (op.kind === 'register_edit'
          && serverVersions.get(`${op.register_key}:${op.target_record_id}`) !== op.base_version) {
          reviews.push(op.client_op_id);
          item = { client_op_id: op.client_op_id, state: 'conflict', reason: 'conflict_manual_review' };
        } else {
          applied.push(op);
          item = { client_op_id: op.client_op_id, state: 'done' };
        }
        ledger.set(op.client_op_id, item);
        return { ...item, replayed: false };
      });
      return { items };
    },
    async get(path) {
      if (!online) throw Object.assign(new Error('offline'), { status: 0 });
      if (path.startsWith('/connect-mobile/offline/status')) {
        return {
          settings: { enabled: true, conflict_policy: 'manual_review' },
          device: { revoked: wipe, wipe_requested: wipe },
          open_reviews: reviews.length,
          last_op_at: '2026-12-24T10:00:00.000Z',
        };
      }
      assert.ok(path.startsWith('/connect-mobile/offline/delta'));
      const cursor = new URLSearchParams(path.split('?')[1]).get('cursor');
      return cursor
        ? { items: [], cursor, has_more: false }
        : { items: [{ kind: 'daily_plan', id: 'plan-1' }], cursor: '2026-12-24T10:00:00.000000Z|daily_plan|plan-1', has_more: false };
    },
  };
  return {
    transport, applied, reviews,
    setOnline: (v: boolean) => { online = v; },
    requestWipe: () => { wipe = true; },
  };
}

describe('offline-first mobile (item 85)', () => {
  it('airplane mode: daily plan + quality inspection queue sealed, sync once, never duplicate', async () => {
    const { backend, store } = await makeStore();
    const server = fakeServer();
    server.setOnline(false);
    await enqueueDailyPlanSite(store,
      { region_id: 7, date: '2026-12-25', site_code: 'SITE-SECRET-1', plan_version: 2 }, 'daily plan');
    await enqueueRegisterCreate(store, 'quality',
      { site_id: 's1', record_type: 'inspection', data: { result: 'pass' } }, 'inspection');
    const dump = JSON.stringify(backend.dump());
    assert.ok(!dump.includes('SITE-SECRET-1'), 'queue is sealed at rest (AES-256-GCM)');
    assert.ok(!dump.includes('inspection'), 'queue payload is sealed at rest');

    const stopped = await replayOfflineOps(store, server.transport, 'dev-1');
    assert.equal(stopped.stopped, 'offline');
    assert.equal((await store.list()).filter((a) => a.state === 'waiting').length, 2);

    server.setOnline(true);
    const first = await replayOfflineOps(store, server.transport, 'dev-1');
    assert.deepEqual(
      { done: first.done, conflict: first.conflict, attention: first.attention },
      { done: 2, conflict: 0, attention: 0 });
    assert.equal(server.applied.length, 2);
    assert.equal((await store.list()).length, 0, 'done ops leave the queue');

    const second = await replayOfflineOps(store, server.transport, 'dev-1');
    assert.equal(second.sent, 0);
    assert.equal(server.applied.length, 2, 'a second sync applies nothing twice');
  });

  it('a version conflict stays for review and is never written silently', async () => {
    const { store } = await makeStore();
    const server = fakeServer();
    await enqueueRegisterEdit(store, 'quality', 'rec-1', 2, { data: { result: 'fail' } }, 'edit inspection');
    const r = await replayOfflineOps(store, server.transport, 'dev-1');
    assert.equal(r.conflict, 1);
    assert.equal(server.applied.length, 0, 'the conflicting edit was not applied');
    assert.equal(server.reviews.length, 1, 'one unified review task');
    const [a] = await store.list();
    assert.equal(a?.state, 'attention');
    assert.equal(a?.reason, 'conflict_manual_review');
    const summary = syncStatusSummary(await store.list(), await server.transport.get('/connect-mobile/offline/status'));
    assert.equal(summary.conflicts, 1);
    assert.equal(summary.enabled, true);
  });

  it('delta sync advances the stored cursor and remote wipe erases the store', async () => {
    const { store } = await makeStore();
    const server = fakeServer();
    const first = await deltaSync(store, server.transport, 'dev-1');
    assert.equal(first.items.length, 1);
    assert.ok(first.cursor?.includes('daily_plan|plan-1'));
    const second = await deltaSync(store, server.transport, 'dev-1');
    assert.equal(second.items.length, 0);
    assert.equal(second.cursor, first.cursor);

    await enqueueRegisterCreate(store, 'permits_hse', { data: { permit_type: 'hot_work' } }, 'permit');
    server.requestWipe();
    assert.equal(await applyRemoteWipeIfRequested(store, server.transport, 'dev-1'), true);
    assert.equal((await store.list()).length, 0);
    assert.equal((await store.state()).entries.length, 0);
  });
});
