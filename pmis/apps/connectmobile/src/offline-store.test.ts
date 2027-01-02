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

describe('generateDeviceKey / EncryptedOfflineStore platform contract', () => {
  it('generates a fresh non-extractable AES-256-GCM key with encrypt/decrypt usages', async () => {
    const key = await generateDeviceKey();
    assert.equal(key.type, 'secret');
    assert.equal(key.extractable, false);
    assert.equal(key.algorithm.name, 'AES-GCM');
    assert.equal((key.algorithm as AesKeyAlgorithm).length, 256);
    assert.deepEqual([...key.usages].sort(), ['decrypt', 'encrypt']);
    await assert.rejects(() => crypto.subtle.exportKey('raw', key));
    const other = await generateDeviceKey();
    assert.notEqual(other, key);
  });

  it('rejects an extractable or wrong-algorithm key instead of downgrading', async () => {
    const extractable = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    const bad = new EncryptedOfflineStore(memoryBackend(), { key: async () => extractable }, () => settings());
    await assert.rejects(() => bad.list(), /offline_key_invalid/);
    const hmac = await crypto.subtle.generateKey(
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    const wrongAlg = new EncryptedOfflineStore(
      memoryBackend(), { key: async () => hmac as unknown as CryptoKey }, () => settings());
    await assert.rejects(() => wrongAlg.list(), /offline_key_invalid/);
  });

  it('fails closed on a tampered sealed record', async () => {
    const { backend, store: st } = await store();
    await st.put({
      id: 'a1', kind: 'note', groupId: 'g', label: 'n',
      createdAt: new Date().toISOString(), state: 'waiting', tries: 0,
    });
    const raw = backend.dump()['cm.queue.a1']!;
    const rec = JSON.parse(raw) as { enc: number; iv: string; ct: string };
    rec.ct = (rec.ct.startsWith('A') ? 'B' : 'A') + rec.ct.slice(1);
    await backend.set('cm.queue.a1', JSON.stringify(rec));
    await assert.rejects(() => st.list(), /offline_decrypt_failed/);
    await backend.set('cm.queue.a1', 'not-json');
    await assert.rejects(() => st.list(), /offline_record_invalid/);
  });

  it('queue lists in created order and done removes only that action', async () => {
    const { store: st } = await store();
    const base = { kind: 'note', groupId: 'g', label: 'n', state: 'waiting' as const, tries: 0 };
    await st.put({ ...base, id: 'a2', createdAt: '2027-01-02T00:02:00.000Z' });
    await st.put({ ...base, id: 'a1', createdAt: '2027-01-02T00:01:00.000Z' });
    assert.deepEqual((await st.list()).map((a) => a.id), ['a1', 'a2']);
    const [first] = await st.list();
    await st.put({ ...first!, state: 'done' });
    assert.deepEqual((await st.list()).map((a) => a.id), ['a2']);
  });
});
