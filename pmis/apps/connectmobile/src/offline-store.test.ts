import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EncryptedOfflineStore, generateDeviceKey, memoryBackend } from './offline-store.js';
import { DEFAULT_CONNECT_MOBILE_SETTINGS, type ConnectMobileSettings } from './settings.js';

const settings = (patch: Partial<ConnectMobileSettings> = {}): ConnectMobileSettings => ({
  ...structuredClone(DEFAULT_CONNECT_MOBILE_SETTINGS),
  enabled: true,
  ...patch,
});

async function store(s: ConnectMobileSettings = settings()) {
  const backend = memoryBackend();
  const key = await generateDeviceKey();
  return { backend, key, store: new EncryptedOfflineStore(backend, { key: async () => key }, () => s) };
}

describe('encrypted offline store', () => {
  it('seals entries and queued actions at rest and reads them back', async () => {
    const { backend, store: st } = await store();
    const entry = {
      kind: 'site', id: 's1', version: '3', fetchedAt: new Date().toISOString(),
      sizeBytes: 128, attachmentLevel: 'none' as const, data: { name: 'SECRET-SITE-NAME' },
    };
    assert.deepEqual(await st.putEntry(entry), { ok: true });
    await st.put({
      id: 'a1', kind: 'notification_read', groupId: 'g1', label: 'read',
      payload: { notification_id: 'n1' }, createdAt: new Date().toISOString(), state: 'waiting', tries: 0,
    });
    const dump = JSON.stringify(backend.dump());
    assert.ok(!dump.includes('SECRET-SITE-NAME'), 'no plaintext at rest');
    assert.ok(!dump.includes('notification_read'), 'no plaintext queue at rest');
    assert.deepEqual((await st.getEntry('site', 's1'))?.data, { name: 'SECRET-SITE-NAME' });
    assert.equal((await st.list()).length, 1);
    const [a] = await st.list();
    await st.put({ ...a!, state: 'done' });
    assert.equal((await st.list()).length, 0);
  });

  it('fails closed with the wrong key', async () => {
    const { backend, store: st } = await store();
    await st.putEntry({
      kind: 'site', id: 's1', version: '1', fetchedAt: new Date().toISOString(),
      sizeBytes: 10, attachmentLevel: 'none', data: { x: 1 },
    });
    const otherKey = await generateDeviceKey();
    const wrong = new EncryptedOfflineStore(backend, { key: async () => otherKey }, () => settings());
    await assert.rejects(() => wrong.getEntry('site', 's1'), /offline_decrypt_failed/);
    await assert.rejects(() => wrong.state(), /offline_decrypt_failed/);
  });

  it('enforces the offline, attachment and budget rules and evicts past the horizon', async () => {
    const off = await store(settings({ offline: { ...settings().offline, enabled: false } }));
    const entry = {
      kind: 'site', id: 's1', version: '1', fetchedAt: new Date().toISOString(),
      sizeBytes: 10, attachmentLevel: 'none' as const, data: {},
    };
    assert.deepEqual(await off.store.putEntry(entry), { ok: false, reason: 'offline_off' });

    const { store: st } = await store(settings({
      offline: { ...settings().offline, maxBriefcaseMb: 1, briefcaseHorizonDays: 7 },
    }));
    assert.deepEqual(
      await st.putEntry({ ...entry, attachmentLevel: 'full' }),
      { ok: false, reason: 'attachments_off' });
    assert.deepEqual(
      await st.putEntry({ ...entry, sizeBytes: 2 * 1024 * 1024 }),
      { ok: false, reason: 'over_budget' });
    const old = new Date(Date.now() - 30 * 86_400_000).toISOString();
    assert.deepEqual(await st.putEntry({ ...entry, fetchedAt: old }), { ok: true });
    assert.equal(await st.evictExpired(), 1);
    assert.equal(await st.getEntry('site', 's1'), null);
  });

  it('wipe removes everything; pending work survives the kill switch', async () => {
    const { backend, store: st } = await store(settings({ killSwitch: true }));
    await st.put({
      id: 'a1', kind: 'device_heartbeat', groupId: 'g', label: 'hb',
      createdAt: new Date().toISOString(), state: 'waiting', tries: 0,
    });
    assert.equal((await st.list()).length, 1, 'pending work is preserved');
    await st.wipe();
    assert.deepEqual(backend.dump(), {});
  });
});
