import { CapgoCapacitorDataStorageSqlite as Sqlite } from '@capgo/capacitor-data-storage-sqlite';
import {
  deviceFieldKey, openFieldAction, openFieldSnapshot, sealFieldAction, sealFieldSnapshot,
  type EncryptedFieldRecord, type FieldAction, type FieldStore,
} from './fieldOutbox';

/**
 * Connect Mobile encrypted SQLite store (Android/iOS native shell only).
 *
 * The offline queue and briefcase snapshots live in a per-user SQLCipher
 * database (the plugin opens it with `encrypted: true, mode: 'secret'`; the
 * passphrase is the app-wide build configuration in capacitor.config.ts).
 * SQLCipher is the outer layer only: every record inside is additionally
 * sealed AES-256-GCM under the per-user non-extractable device key, exactly
 * like the web IndexedDB store, so a copied database file is ciphertext
 * twice over and the sealing key never leaves the device key store.
 * There is no plaintext fallback: if the encrypted store cannot open, or a
 * record does not decrypt, the store fails closed and nothing is sent.
 *
 * One table, keys prefixed `action:` / `snapshot:`. The plugin keeps one
 * store open at a time, so every operation is serialised through one queue
 * and re-opens this user's store before it runs.
 */

const REGISTRY_KEY = 'connect-mobile.sqlite-field-dbs';
const TABLE = 'records';

/** Database name carries a hash of the user id, never the id itself. */
export async function sqliteFieldDbName(userId: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(userId));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `sham-field-${hex.slice(0, 32)}`;
}

// In-memory mirror of the registry: sign-out wipe must find every database
// opened in this session even where localStorage is unavailable or cleared.
const sessionDbs = new Set<string>();

function registeredDbs(): string[] {
  try {
    const raw = localStorage.getItem(REGISTRY_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    const persisted = Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
    return [...new Set([...persisted, ...sessionDbs])];
  } catch {
    return [...sessionDbs];
  }
}

function registerDb(name: string): void {
  sessionDbs.add(name);
  try {
    const list = registeredDbs();
    localStorage.setItem(REGISTRY_KEY, JSON.stringify(list));
  } catch {
    // Registry persistence is only for sign-out wipe discovery across
    // restarts; the in-memory mirror still covers this session.
  }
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

interface StoredRecord { enc: 1; iv: string; ct: string }

const encodeRecord = (rec: EncryptedFieldRecord): string =>
  JSON.stringify({ enc: 1, iv: b64(rec.iv), ct: b64(new Uint8Array(rec.ct)) } satisfies StoredRecord);

function decodeRecord(raw: string): EncryptedFieldRecord {
  let rec: StoredRecord;
  try {
    rec = JSON.parse(raw) as StoredRecord;
  } catch {
    throw new Error('field_record_invalid');
  }
  if (rec.enc !== 1 || typeof rec.iv !== 'string' || typeof rec.ct !== 'string') {
    throw new Error('field_record_invalid');
  }
  return { enc: 1, iv: unb64(rec.iv), ct: unb64(rec.ct).buffer };
}

let queue: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch((err: unknown) => { console.warn('[sqlite-store] queued work failed:', err instanceof Error ? err.name : 'unknown'); });
  return run;
}

/** The native FieldStore: encrypted SQLite, per user, sealed records. */
export function sqliteFieldStore(userId: string): FieldStore {
  let dbName: Promise<string> | null = null;
  const name = (): Promise<string> => (dbName ??= sqliteFieldDbName(userId));
  const actionContext = async (id: string) => `${await name()}:actions:${id}:v1`;
  const snapshotContext = async (key: string) => `${await name()}:snapshots:${key}:v1`;

  const open = async (): Promise<void> => {
    const database = await name();
    registerDb(database);
    await Sqlite.openStore({ database, table: TABLE, encrypted: true, mode: 'secret' });
  };
  const op = <T>(work: () => Promise<T>): Promise<T> => serial(async () => { await open(); return work(); });

  return {
    getSnapshot: (key) => op(async () => {
      const { value } = await Sqlite.get({ key: `snapshot:${key}` });
      if (value === null || value === undefined) return null;
      const k = await deviceFieldKey(userId, false);
      return openFieldSnapshot(k, await snapshotContext(key), decodeRecord(value));
    }),
    putSnapshot: (key, data, now = new Date()) => op(async () => {
      const k = await deviceFieldKey(userId, true);
      const sealed = await sealFieldSnapshot(k, await snapshotContext(key), { at: now.toISOString(), data });
      await Sqlite.set({ key: `snapshot:${key}`, value: encodeRecord(sealed) });
    }),
    list: () => op(async () => {
      const { keys } = await Sqlite.keys();
      const actions: FieldAction[] = [];
      let k: CryptoKey | null = null;
      for (const key of keys ?? []) {
        if (!key.startsWith('action:')) continue;
        const id = key.slice('action:'.length);
        const { value } = await Sqlite.get({ key });
        if (value === null || value === undefined) continue;
        k ??= await deviceFieldKey(userId, false);
        actions.push(await openFieldAction(k, await actionContext(id), id, decodeRecord(value)));
      }
      return actions.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
    }),
    put: (a) => op(async () => {
      const k = await deviceFieldKey(userId, true);
      const sealed = await sealFieldAction(k, await actionContext(a.id), a);
      await Sqlite.set({ key: `action:${a.id}`, value: encodeRecord(sealed) });
    }),
    remove: (id) => op(async () => { await Sqlite.remove({ key: `action:${id}` }); }),
    clear: () => op(async () => { await Sqlite.clear(); }),
  };
}

/** Sign-out / change of user: every encrypted SQLite field database of this device goes. */
export async function wipeSqliteFieldStores(): Promise<void> {
  const names = registeredDbs();
  await serial(async () => {
    for (const database of names) {
      await Sqlite.deleteStore({ database, table: TABLE, encrypted: true, mode: 'secret' }).catch((err: unknown) => { console.warn('[sqlite-wipe] failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    }
  });
  sessionDbs.clear();
  try { localStorage.removeItem(REGISTRY_KEY); } catch { /* nothing to clear */ }
}
