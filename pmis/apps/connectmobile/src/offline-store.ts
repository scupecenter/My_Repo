/**
 * Connect Mobile encrypted offline store: the implementation behind the offline.ts contract.
 *
 * Every briefcase entry and every queued action is sealed with AES-256-GCM under a non-extractable device key
 * (the shell keeps the key in the platform keystore: iOS Keychain / Android Keystore, never in the store itself)
 * and kept in a plain key/value backend the shell supplies (Capacitor Preferences or SQLite). There is no plaintext
 * fallback: without WebCrypto, or when a record does not decrypt, the store fails closed and nothing is read or
 * sent. The settings rules of offline.ts are enforced on every write (offline on, attachment policy, size budget),
 * entries past the horizon are evicted on open and on sync, and the kill switch preserves the store and the queue.
 */
import { evictable, mayStore, type BriefcaseEntry, type BriefcaseState } from './offline.js';
import type { ConnectMobileSettings } from './settings.js';
import type { ConnectMobileAction, SyncStore } from './sync.js';
import { wipeRevokedDevice, type RevocationReport } from './device-revocation.js';

/** The plain storage the shell supplies. Values are always sealed records, never plaintext. */
export interface KeyValueBackend {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
}

/** Where the device key comes from. The shell answers with the keystore key; tests generate one. */
export interface DeviceKeyProvider {
  key(): Promise<CryptoKey>;
}

const ENTRY_PREFIX = 'cm.briefcase.';
const ACTION_PREFIX = 'cm.queue.';
const INDEX_KEY = 'cm.briefcase.index';

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle || typeof c.getRandomValues !== 'function') throw new Error('offline_encryption_unavailable');
  return c.subtle;
}

/** A fresh non-extractable AES-256-GCM device key. The shell stores it in the platform keystore. */
export async function generateDeviceKey(): Promise<CryptoKey> {
  return subtle().generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function checkedKey(k: CryptoKey): CryptoKey {
  const alg = k?.algorithm as { name?: string; length?: number } | undefined;
  if (!k || k.type !== 'secret' || k.extractable !== false || alg?.name !== 'AES-GCM' || alg.length !== 256
    || !k.usages?.includes('encrypt') || !k.usages?.includes('decrypt')) {
    throw new Error('offline_key_invalid');
  }
  return k;
}

const b64 = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const unb64 = (s: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

interface SealedRecord { enc: 1; iv: string; ct: string }

async function seal(key: CryptoKey, context: string, value: unknown): Promise<string> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(context), tagLength: 128 }, key, plain);
  const rec: SealedRecord = { enc: 1, iv: b64(iv), ct: b64(new Uint8Array(ct)) };
  return JSON.stringify(rec);
}

async function open<T>(key: CryptoKey, context: string, raw: string): Promise<T> {
  let rec: SealedRecord;
  try {
    rec = JSON.parse(raw) as SealedRecord;
  } catch {
    throw new Error('offline_record_invalid');
  }
  if (rec.enc !== 1 || typeof rec.iv !== 'string' || typeof rec.ct !== 'string') throw new Error('offline_record_invalid');
  let plain: ArrayBuffer;
  try {
    plain = await subtle().decrypt(
      { name: 'AES-GCM', iv: unb64(rec.iv), additionalData: new TextEncoder().encode(context), tagLength: 128 },
      key, unb64(rec.ct));
  } catch {
    throw new Error('offline_decrypt_failed');
  }
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

export interface StoredBriefcaseEntry extends BriefcaseEntry {
  /** The record content the briefcase carries for offline work. Sealed at rest like everything else. */
  data: unknown;
}

export class EncryptedOfflineStore implements SyncStore {
  constructor(
    private readonly backend: KeyValueBackend,
    private readonly keys: DeviceKeyProvider,
    private readonly settings: () => ConnectMobileSettings,
  ) {}

  private async key(): Promise<CryptoKey> {
    return checkedKey(await this.keys.key());
  }

  private async index(): Promise<BriefcaseEntry[]> {
    const raw = await this.backend.get(INDEX_KEY);
    if (raw === null) return [];
    return open<BriefcaseEntry[]>(await this.key(), INDEX_KEY, raw);
  }

  private async saveIndex(entries: BriefcaseEntry[]): Promise<void> {
    await this.backend.set(INDEX_KEY, await seal(await this.key(), INDEX_KEY, entries));
  }

  async state(): Promise<BriefcaseState> {
    const entries = await this.index();
    return { entries, totalBytes: entries.reduce((n, e) => n + e.sizeBytes, 0) };
  }

  /**
   * Stores one briefcase entry under the settings rules. Refuses (and stores nothing) when offline is off, the
   * attachment policy forbids the level, or the size budget would break. Replacing an entry frees its old size.
   */
  async putEntry(entry: StoredBriefcaseEntry): Promise<{ ok: true } | { ok: false; reason: string }> {
    const settings = this.settings();
    const entries = await this.index();
    const rest = entries.filter((e) => !(e.kind === entry.kind && e.id === entry.id));
    const verdict = mayStore(settings, entry, {
      entries: rest,
      totalBytes: rest.reduce((n, e) => n + e.sizeBytes, 0),
    });
    if (!verdict.ok) return verdict;
    const storageKey = `${ENTRY_PREFIX}${entry.kind}:${entry.id}`;
    const { data, ...meta } = entry;
    await this.backend.set(storageKey, await seal(await this.key(), storageKey, data));
    await this.saveIndex([...rest, meta]);
    return { ok: true };
  }

  async getEntry(kind: string, id: string): Promise<StoredBriefcaseEntry | null> {
    const meta = (await this.index()).find((e) => e.kind === kind && e.id === id);
    if (!meta) return null;
    const storageKey = `${ENTRY_PREFIX}${kind}:${id}`;
    const raw = await this.backend.get(storageKey);
    if (raw === null) return null;
    return { ...meta, data: await open(await this.key(), storageKey, raw) };
  }

  async removeEntry(kind: string, id: string): Promise<void> {
    await this.backend.remove(`${ENTRY_PREFIX}${kind}:${id}`);
    await this.saveIndex((await this.index()).filter((e) => !(e.kind === kind && e.id === id)));
  }

  /** Deletes every entry past the briefcase horizon. Returns how many were evicted. */
  async evictExpired(now: string = new Date().toISOString()): Promise<number> {
    const stale = evictable(this.settings(), await this.state(), now);
    for (const e of stale) await this.removeEntry(e.kind, e.id);
    return stale.length;
  }

  // The sync queue (sync.ts SyncStore): queued actions are sealed exactly like briefcase entries, so pending work
  // survives the kill switch and a restart, and is never readable at rest.
  async list(): Promise<ConnectMobileAction[]> {
    const key = await this.key();
    const out: ConnectMobileAction[] = [];
    for (const storageKey of await this.backend.keys(ACTION_PREFIX)) {
      const raw = await this.backend.get(storageKey);
      if (raw === null) continue;
      out.push(await open<ConnectMobileAction>(key, storageKey, raw));
    }
    return out.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  }

  async put(action: ConnectMobileAction): Promise<void> {
    const storageKey = `${ACTION_PREFIX}${action.id}`;
    if (action.state === 'done') {
      await this.backend.remove(storageKey);
      return;
    }
    await this.backend.set(storageKey, await seal(await this.key(), storageKey, action));
  }

  /**
   * Server revocation wipe (trust item 20): removes every sealed briefcase
   * entry and queued action plus the index, then reports the wipe counts to
   * the server door the shell supplies. Nothing plaintext is read.
   */
  async wipeRevoked(
    deviceId: string,
    report: (r: RevocationReport) => Promise<void>,
  ): Promise<RevocationReport> {
    const r = await wipeRevokedDevice(this.backend, deviceId, report);
    await this.backend.remove(INDEX_KEY);
    return r;
  }

  /** Explicit sign-out wipe. The kill switch never calls this: it preserves data and pending work. */
  async wipe(): Promise<void> {
    for (const prefix of [ENTRY_PREFIX, ACTION_PREFIX]) {
      for (const k of await this.backend.keys(prefix)) await this.backend.remove(k);
    }
    await this.backend.remove(INDEX_KEY);
  }
}

/** An in-memory backend for tests and the web fallback. Records are still sealed; nothing is kept at rest. */
export function memoryBackend(): KeyValueBackend & { dump(): Record<string, string> } {
  const map = new Map<string, string>();
  return {
    async get(key) { return map.get(key) ?? null; },
    async set(key, value) { map.set(key, value); },
    async remove(key) { map.delete(key); },
    async keys(prefix) { return [...map.keys()].filter((k) => k.startsWith(prefix)); },
    dump() { return Object.fromEntries(map); },
  };
}
