import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generateDeviceKey, memoryBackend } from './offline-store.js';
import { createOfflineRuntime } from './offline-runtime.js';
import { DEFAULT_CONNECT_MOBILE_SETTINGS, type ConnectMobileSettings } from './settings.js';
import type { ConnectMobileAction, SendOutcome } from './sync.js';

const settings = (patch: Partial<ConnectMobileSettings> = {}): ConnectMobileSettings => ({
  ...structuredClone(DEFAULT_CONNECT_MOBILE_SETTINGS),
  enabled: true,
  ...patch,
});

const action = (patch: Partial<ConnectMobileAction> = {}): ConnectMobileAction => ({
  id: 'a1',
  kind: 'notification_read',
  groupId: 'g1',
  label: 'read',
  payload: { notification_id: 'n1' },
  createdAt: new Date().toISOString(),
  state: 'waiting',
  tries: 0,
  ...patch,
});

async function runtime(
  s: ConnectMobileSettings = settings(),
  send: (a: ConnectMobileAction) => Promise<SendOutcome> = async () => ({ kind: 'ok' }),
  network: 'wifi' | 'cellular' | 'none' = 'wifi',
  revocation?: { deviceId: string; revokedDeviceIds: readonly string[] },
) {
  const backend = memoryBackend();
  const key = await generateDeviceKey();
  const flow = createOfflineRuntime({
    backend,
    keys: { key: async () => key },
    settings: () => s,
    send,
    network: () => network,
    revocation,
  });
  return { backend, flow };
}

describe('offline runtime flow', () => {
  it('queues through the encrypted store and syncs the sealed queue in order', async () => {
    const sent: string[] = [];
    const { backend, flow } = await runtime(settings(), async (a) => {
      sent.push(a.id);
      return { kind: 'ok' };
    });
    assert.deepEqual(await flow.queueAction(action()), { ok: true });
    assert.deepEqual(
      await flow.queueAction(action({ id: 'a2', createdAt: new Date(Date.now() + 1000).toISOString() })),
      { ok: true },
    );
    assert.ok(!JSON.stringify(backend.dump()).includes('notification_read'), 'queue is sealed at rest');
    assert.equal((await flow.pendingActions()).length, 2);
    const synced = await flow.syncNow();
    assert.equal(synced.sent, 2);
    assert.equal(synced.attention, 0);
    assert.ok(!synced.stopped);
    assert.deepEqual(sent, ['a1', 'a2']);
    assert.equal((await flow.pendingActions()).length, 0);
  });

  it('never queues approvals or other online-only kinds', async () => {
    const { flow } = await runtime();
    assert.deepEqual(
      await flow.queueAction(action({ kind: 'approval_decide' })),
      { ok: false, reason: 'online_only' },
    );
    assert.equal((await flow.pendingActions()).length, 0);
  });

  it('refuses to queue or sync while disabled, killed, or offline is off, preserving pending work', async () => {
    const killed = await runtime(settings({ killSwitch: true }));
    assert.deepEqual(await killed.flow.queueAction(action()), { ok: false, reason: 'kill_switch' });
    assert.deepEqual(await killed.flow.syncNow(), { sent: 0, attention: 0, stopped: 'kill_switch' });

    const off = await runtime(settings({ offline: { ...settings().offline, enabled: false } }));
    assert.deepEqual(await off.flow.queueAction(action()), { ok: false, reason: 'offline_off' });

    const disabled = await runtime(settings({ enabled: false }));
    assert.deepEqual(await disabled.flow.queueAction(action()), { ok: false, reason: 'disabled' });
    assert.deepEqual(await disabled.flow.syncNow(), { sent: 0, attention: 0, stopped: 'disabled' });
  });

  it('holds sync on a network the settings forbid and never syncs a revoked device', async () => {
    const wifiOnly = settings({ offline: { ...settings().offline, wifiOnlySync: true } });
    const held = await runtime(wifiOnly, async () => ({ kind: 'ok' }), 'cellular');
    assert.deepEqual(await held.flow.queueAction(action()), { ok: true });
    assert.deepEqual(await held.flow.syncNow(), { sent: 0, attention: 0, stopped: 'offline' });
    assert.equal((await held.flow.pendingActions()).length, 1);

    const revoked = await runtime(settings(), async () => ({ kind: 'ok' }), 'wifi', {
      deviceId: 'dev-1',
      revokedDeviceIds: ['dev-1'],
    });
    assert.deepEqual(await revoked.flow.queueAction(action()), { ok: true });
    assert.deepEqual(await revoked.flow.syncNow(), { sent: 0, attention: 0, stopped: 'revoked' });
    assert.equal((await revoked.flow.pendingActions()).length, 1);
  });

  it('caches briefcase entries sealed, reads them back, evicts expired on sync, and wipes on revocation', async () => {
    const { backend, flow } = await runtime();
    const entry = {
      kind: 'site', id: 's1', version: '3', fetchedAt: new Date().toISOString(),
      sizeBytes: 128, attachmentLevel: 'none' as const, data: { name: 'SECRET-SITE-NAME' },
    };
    assert.deepEqual(await flow.cacheEntry(entry), { ok: true });
    assert.ok(!JSON.stringify(backend.dump()).includes('SECRET-SITE-NAME'), 'briefcase is sealed at rest');
    assert.deepEqual((await flow.readEntry('site', 's1'))?.data, { name: 'SECRET-SITE-NAME' });
    assert.equal((await flow.briefcaseState()).entries.length, 1);

    const old = new Date(Date.now() - 400 * 86_400_000).toISOString();
    assert.deepEqual(await flow.cacheEntry({ ...entry, id: 's2', fetchedAt: old }), { ok: true });
    await flow.syncNow();
    assert.ok(!(await flow.readEntry('site', 's2')), 'expired entry evicted on sync');
    assert.ok(await flow.readEntry('site', 's1'));

    let reported: unknown;
    const report = await flow.wipeRevoked('dev-1', async (r) => { reported = r; });
    assert.equal(report.device_id, 'dev-1');
    assert.ok(report.wiped_entries >= 1);
    assert.deepEqual(reported, report);
    assert.ok(!(await flow.readEntry('site', 's1')));
    assert.equal((await flow.pendingActions()).length, 0);
  });
});
