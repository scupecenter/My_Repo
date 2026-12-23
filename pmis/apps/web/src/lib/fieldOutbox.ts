/**
 * Field mode (contract 0.15.340): the queue of actions a site team did without a connection. Kept on the device in IndexedDB, one database per signed-in
 * user, and wiped on sign-out and on a change of user. Only what the user could already see and did on purpose is stored: a photo they took, a "submit
 * the fix" they pressed, a register record they entered, a task they completed. Nothing here is a permission: the server checks the rights again when an action is sent.
 *
 * At rest every queued action and every saved snapshot is encrypted with AES-256-GCM under a non-extractable per-user key that lives in the same
 * per-user database (never in localStorage, never extractable, wiped with the database on sign-out). Photos, GPS coordinates, signatures, answers,
 * payloads and snapshot data are inside the ciphertext; only the record id / snapshot key stays in the clear, as the IndexedDB key. This protects the
 * stored bytes against being read as files or by another origin; it cannot protect against script running in this origin or an unlocked signed-in
 * session, which can ask the browser to decrypt. There is no plaintext fallback: without WebCrypto (a secure context) or when a record does not
 * decrypt, the store fails closed and nothing is sent. Records written by older versions in plaintext are read once and re-written encrypted
 * (migration sweep on first use, and again for anything a read still finds in plaintext).
 */

export type FieldActionKind = 'snag_photo' | 'snag_submit' | 'record_create' | 'record_edit' | 'task_complete' | (string & {});
/** The kinds of the original snag queue; every other kind is sent by a sender registered for it (lib/fieldSync registerFieldSender). */
export const SNAG_KINDS: readonly string[] = ['snag_photo', 'snag_submit'];
/** FT-01: offline register-record entry + task completion. The senders live in lib/fieldOffline.ts and register through registerFieldSender. */
export const OFFLINE_KINDS: readonly string[] = ['record_create', 'record_edit', 'task_complete'];
/** waiting: queued, sent on the next sync; attention: the server refused or the world changed, the person decides; done: sent (kept briefly for the list). */
type FieldActionState = 'waiting' | 'attention' | 'done';

export interface FieldAction {
  /** Client id; also the Idempotency-Key of the request, so a replay after a lost answer returns the first answer. */
  id: string;
  kind: FieldActionKind;
  /** Snag kinds: the snag. Other kinds leave it empty and use groupId. */
  snagId?: string;
  snagLabel?: string;
  /** WH-5: what the action belongs to (an equipment item, a purchase order, a record). Actions of one group are sent in order and stop together when one needs attention. Defaults to snagId. */
  groupId?: string;
  /** WH-5: the text the person sees for a non-snag action. Defaults to snagLabel. */
  label?: string;
  /** WH-5: the body of a non-snag action, plain JSON only (what the sender of the kind needs).
   * FT-01 payloads (see lib/fieldOffline.ts): record_create { registerKey, input: RegisterRecordInput }; record_edit { registerKey, recordId, version, patch: RegisterRecordPatch }
   * (version = the version read on the device; the sender refuses to send when the server version moved); task_complete { taskId, version }. */
  payload?: Record<string, unknown>;  createdAt: string;
  state: FieldActionState;
  tries: number;
  /** Why it needs attention (a problem code of the server, or one of the client codes below). */
  reason?: string;
  /** Plain text for the person: what the server said. */
  message?: string;
  // photo
  blob?: Blob;
  fileName?: string;
  shotType?: string | null;
  /** The moment the photo was taken on the device, and where (taken at capture, never at sync). */
  capturedAt?: string;
  lat?: number | null;
  lon?: number | null;
  inAppCamera?: boolean;
  // field form (0.15.1496): the site, the kind, the answers and the signature drawn on the device (a PNG data URL)
  siteId?: string;
  formCode?: string;
  answers?: Record<string, unknown>;
  signature?: string | null;
  signerName?: string | null;
  // register entry (0.15.1502): a new record (no recordId) or a change of one (recordId and the version it was read at) of an allowed register
  registerKey?: string;
  recordId?: string;
  baseVersion?: number;
  recordData?: Record<string, unknown>;
  /** Visit checklist photos (0.15.1507): check item key to a small JPEG data URL, taken on the device. */
  photos?: Record<string, string>;
  /** KCP/Smart QC links (1510): task / work order / acceptance / reworked submission. */
  links?: { task_id?: string | null; work_order_ref?: string | null; acceptance_record_id?: string | null; rework_of_submission_id?: string | null };
  /** MB-02: the stamp of the camera (site, registered point, device point, time, engineer, task); the server stores it and draws it on the photo. */
  stamp?: Record<string, string | number | null>;
}

/** The group an action is ordered and blocked by. */
export const groupOf = (a: Pick<FieldAction, 'groupId' | 'snagId' | 'id'>): string => a.groupId ?? a.snagId ?? a.id;
/** The text shown for an action. */
export const labelOf = (a: Pick<FieldAction, 'label' | 'snagLabel'>): string => a.label ?? a.snagLabel ?? '';

/** The last read of a list (my tasks, the snags of a site), kept so the screen still shows it without a connection. */
export interface FieldSnapshot { at: string; data: unknown }

export interface FieldStore {
  getSnapshot(key: string): Promise<FieldSnapshot | null>;
  putSnapshot(key: string, data: unknown, now?: Date): Promise<void>;
  list(): Promise<FieldAction[]>;
  put(a: FieldAction): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

/** In memory: used by the tests and where IndexedDB does not exist. Nothing is kept at rest, so nothing is encrypted here. */
export function memoryStore(): FieldStore {
  const m = new Map<string, FieldAction>();
  const snaps = new Map<string, FieldSnapshot>();
  return {
    getSnapshot: async (key) => snaps.get(key) ?? null,
    putSnapshot: async (key, data, now = new Date()) => { snaps.set(key, { at: now.toISOString(), data }); },
    list: async () => [...m.values()].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)),
    put: async (a) => { m.set(a.id, { ...a }); },
    remove: async (id) => { m.delete(id); },
    clear: async () => { m.clear(); snaps.clear(); },
  };
}

/* ------------------------------------------------------------------ encryption at rest (AES-256-GCM, non-extractable per-user key) */

/** What is actually stored for an action or a snapshot: a random IV and the ciphertext. The id / snapshot key rides beside it as the store key. */
export interface EncryptedFieldRecord { enc: 1; iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Buffers from another realm fail `instanceof`: WebCrypto hands back buffers of its own realm, and the jsdom tests stub Node's WebCrypto, so a
 * sealed record's ciphertext is a Node ArrayBuffer while this code's ArrayBuffer is jsdom's. The `toStringTag` does not depend on the realm.
 */
const isArrayBuffer = (v: unknown): v is ArrayBuffer =>
  typeof v === 'object' && v !== null && Object.prototype.toString.call(v) === '[object ArrayBuffer]';
const isUint8Array = (v: unknown): v is Uint8Array =>
  typeof v === 'object' && v !== null && Object.prototype.toString.call(v) === '[object Uint8Array]';

/** How a stored record reads: sealed by this code, plaintext from an older version, or neither (corrupt or tampered: fail closed). */
export function fieldRecordKind(v: unknown): 'encrypted' | 'legacy' | 'invalid' {
  if (!isRecord(v)) return 'invalid';
  if (!('enc' in v)) return 'legacy';
  const iv = v.iv, ct = v.ct;
  const ctBytes = isArrayBuffer(ct) || isUint8Array(ct) ? (ct as { byteLength: number }).byteLength : -1;
  // 12-byte IV, and a ciphertext longer than the 16-byte GCM tag alone
  return v.enc === 1 && isUint8Array(iv) && iv.byteLength === 12 && ctBytes > 16 ? 'encrypted' : 'invalid';
}

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle || typeof c.getRandomValues !== 'function') throw new Error('field_encryption_unavailable');
  return c.subtle;
}

/** A fresh per-user key. Non-extractable: the browser will use it but never hand the bytes out, so it can only live in IndexedDB. */
export async function generateFieldKey(): Promise<CryptoKey> {
  return subtle().generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** A key read back from IndexedDB must be exactly the kind generateFieldKey makes; anything else is corruption and fails closed. */
function checkedKey(v: unknown): CryptoKey {
  const k = v as CryptoKey | null;
  const alg = k?.algorithm as AesKeyAlgorithm | undefined;
  if (!k || typeof k !== 'object' || k.type !== 'secret' || k.extractable !== false || alg?.name !== 'AES-GCM' || alg.length !== 256
    || !k.usages?.includes('encrypt') || !k.usages?.includes('decrypt')) throw new Error('field_key_invalid');
  return k;
}

const readBlob = async (blob: Blob): Promise<ArrayBuffer> => {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error ?? new Error('field_blob_read'));
    r.readAsArrayBuffer(blob);
  });
};

/**
 * Seals a JSON header plus optional photo bytes: [4-byte header length][header JSON][photo bytes], encrypted as one GCM message.
 * The context (database, store, record id) is the additional authenticated data, so a ciphertext cannot be moved to another record or user.
 */
async function seal(key: CryptoKey, context: string, header: unknown, blob?: Blob): Promise<EncryptedFieldRecord> {
  const headerJson = JSON.stringify(header);
  if (headerJson === undefined) throw new Error('field_encrypt_failed');
  const headerBytes = new TextEncoder().encode(headerJson);
  const blobBytes = blob ? new Uint8Array(await readBlob(blob)) : new Uint8Array(0);
  const plain = new Uint8Array(4 + headerBytes.byteLength + blobBytes.byteLength);
  new DataView(plain.buffer).setUint32(0, headerBytes.byteLength);
  plain.set(headerBytes, 4);
  plain.set(blobBytes, 4 + headerBytes.byteLength);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(context), tagLength: 128 }, key, plain);
  return { enc: 1, iv, ct };
}

async function openSealed(key: CryptoKey, context: string, rec: unknown): Promise<{ header: Record<string, unknown>; blobBytes: ArrayBuffer }> {
  if (fieldRecordKind(rec) !== 'encrypted') throw new Error('field_record_invalid');
  const { iv, ct } = rec as EncryptedFieldRecord;
  let plain: ArrayBuffer;
  try {
    plain = await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(context), tagLength: 128 }, key, ct);
  } catch (e) {
    throw new Error('field_decrypt_failed', { cause: e });
  }
  if (plain.byteLength < 4) throw new Error('field_record_invalid');
  const headerLen = new DataView(plain).getUint32(0);
  if (headerLen === 0 || 4 + headerLen > plain.byteLength) throw new Error('field_record_invalid');
  let header: unknown;
  try { header = JSON.parse(new TextDecoder().decode(new Uint8Array(plain, 4, headerLen))); } catch { throw new Error('field_record_invalid'); }
  if (!isRecord(header)) throw new Error('field_record_invalid');
  return { header, blobBytes: plain.slice(4 + headerLen) };
}

/** Seals one queued action, photo bytes included. Everything but the id ends up inside the ciphertext. */
export async function sealFieldAction(key: CryptoKey, context: string, a: FieldAction): Promise<EncryptedFieldRecord> {
  const { blob, ...rest } = a;
  return seal(key, context, { action: rest, blobType: blob ? blob.type : null, blobSize: blob ? blob.size : null }, blob);
}

/** Opens a sealed action. Any mismatch (id, shape, photo size) or a failed GCM check throws: the queue fails closed, nothing is sent. */
export async function openFieldAction(key: CryptoKey, context: string, id: string, rec: unknown): Promise<FieldAction> {
  const { header, blobBytes } = await openSealed(key, context, rec);
  const a = header.action;
  if (!isRecord(a) || a.id !== id || typeof a.kind !== 'string' || typeof a.createdAt !== 'string' || typeof a.state !== 'string' || typeof a.tries !== 'number') {
    throw new Error('field_record_invalid');
  }
  const blobSize = header.blobSize, blobType = header.blobType;
  if (blobSize === null && blobType === null) {
    if (blobBytes.byteLength !== 0) throw new Error('field_record_invalid');
    return a as unknown as FieldAction;
  }
  if (typeof blobSize !== 'number' || typeof blobType !== 'string' || blobBytes.byteLength !== blobSize) throw new Error('field_record_invalid');
  return { ...(a as unknown as FieldAction), blob: new Blob([blobBytes], { type: blobType }) };
}

/** Seals one saved snapshot (the last read of a list, with the moment it was read). */
export async function sealFieldSnapshot(key: CryptoKey, context: string, snap: FieldSnapshot): Promise<EncryptedFieldRecord> {
  return seal(key, context, { at: snap.at, data: snap.data });
}

export async function openFieldSnapshot(key: CryptoKey, context: string, rec: unknown): Promise<FieldSnapshot> {
  const { header, blobBytes } = await openSealed(key, context, rec);
  if (typeof header.at !== 'string' || blobBytes.byteLength !== 0) throw new Error('field_record_invalid');
  return { at: header.at, data: header.data };
}

/** A plaintext action from an older version, checked before it is trusted or migrated. */
function legacyAction(v: unknown): FieldAction {
  if (!isRecord(v) || typeof v.id !== 'string' || typeof v.kind !== 'string' || typeof v.createdAt !== 'string' || typeof v.state !== 'string' || typeof v.tries !== 'number') {
    throw new Error('field_record_invalid');
  }
  return v as unknown as FieldAction;
}

function legacySnapshot(v: unknown): { key: string } & FieldSnapshot {
  if (!isRecord(v) || typeof v.key !== 'string' || typeof v.at !== 'string') throw new Error('field_record_invalid');
  return v as unknown as { key: string } & FieldSnapshot;
}

/* ------------------------------------------------------------------ IndexedDB store */

const STORE = 'actions';
const SNAP = 'snapshots';
const KEYS = 'keys';
const KEY_ID = 'field-key-v1';
const DB_VERSION = 2;

/** Databases this page has opened, so sign-out can close and delete them even where indexedDB.databases() does not exist. */
const knownDbNames = new Set<string>();
const openDbs = new Map<string, Set<IDBDatabase>>();
/** Databases whose plaintext records this page has already swept into ciphertext. Reads still migrate anything they find in plaintext. */
const sweptDbs = new Set<string>();
const sweeping = new Map<string, Promise<void>>();

function trackDb(name: string, db: IDBDatabase): void {
  knownDbNames.add(name);
  const set = openDbs.get(name) ?? new Set<IDBDatabase>();
  set.add(db);
  openDbs.set(name, set);
}

function untrackDb(name: string, db: IDBDatabase): void {
  openDbs.get(name)?.delete(db);
}

/** IndexedDB store of one user: the database name carries the user id, so two people on one device never see each other's queue. */
export function indexedDbStore(userId: string): FieldStore {
  const name = `sham-field-${userId}`;
  // The database of the alternate name is moved once, below, so pending offline actions are kept.
  const LEGACY_NAME = `gsdn-field-${userId}`;
  knownDbNames.add(name);
  const actionContext = (id: string) => `${name}:${STORE}:${id}:v1`;
  const snapshotContext = (key: string) => `${name}:${SNAP}:${key}:v1`;
  let opened: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> => {
    if (opened) return opened;
    const p = new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(name, DB_VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(SNAP)) db.createObjectStore(SNAP, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS, { keyPath: 'id' });
      };
      r.onsuccess = () => {
        const db = r.result;
        trackDb(name, db);
        // Another tab upgrading or wiping the database: close so it is not blocked, and let the next use reopen.
        db.onversionchange = () => { db.close(); untrackDb(name, db); if (opened === p) opened = null; };
        // Move the records of the legacy database first; best-effort, a failure leaves it untouched and the next open retries.
        void migrateLegacy(db).catch(() => undefined).finally(() => resolve(db));
      };
      r.onerror = () => reject(r.error ?? new Error('indexeddb'));
      r.onblocked = () => reject(new Error('indexeddb_blocked'));
    });
    opened = p;
    // A failed open (for example blocked by an older tab) must not poison this store for the rest of the page.
    p.catch(() => { if (opened === p) opened = null; });
    return p;
  };
  /** Copies every record of the legacy database into the new one, then deletes the legacy database. Best-effort: on any
   * failure the legacy database is left untouched and the next open retries, so nothing is ever dropped silently. */
  const migrateLegacy = async (db: IDBDatabase): Promise<void> => {
    const list = await (indexedDB as IDBFactory & { databases?: () => Promise<{ name?: string }[]> }).databases?.().catch(() => undefined);
    if (!list || !list.some((d) => d.name === LEGACY_NAME)) return;
    const legacy = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(LEGACY_NAME);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('indexeddb'));
    });
    try {
      const readAll = <T>(store: string): Promise<T[]> => new Promise<T[]>((resolve, reject) => {
        const tx = legacy.transaction(store, 'readonly');
        const req = tx.objectStore(store).getAll();
        req.onsuccess = () => resolve(req.result as T[]);
        req.onerror = () => reject(tx.error ?? new Error('indexeddb'));
      });
      const has = (store: string) => legacy.objectStoreNames.contains(store);
      const actions = has(STORE) ? await readAll<FieldAction>(STORE) : [];
      const snaps = has(SNAP) ? await readAll<{ key: string } & FieldSnapshot>(SNAP) : [];
      if (actions.length > 0 || snaps.length > 0) {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([STORE, SNAP], 'readwrite');
          for (const a of actions) tx.objectStore(STORE).put(a);
          for (const s of snaps) tx.objectStore(SNAP).put(s);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('indexeddb'));
          tx.onabort = () => reject(tx.error ?? new Error('indexeddb'));
        });
      }
    } finally {
      legacy.close();
    }
    await new Promise<void>((res) => {
      const r = indexedDB.deleteDatabase(LEGACY_NAME);
      r.onsuccess = r.onerror = r.onblocked = () => res();
    });
  };
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, store: string = STORE): Promise<T> => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error('indexeddb'));
      tx.onabort = () => reject(tx.error ?? new Error('indexeddb'));
    });
  };
  /** One transaction over several stores, with request chaining inside it (no awaits: an idle transaction commits by itself). */
  const transact = async (stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => void): Promise<void> => {
    const db = await open();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('indexeddb'));
      tx.onabort = () => reject(tx.error ?? new Error('indexeddb'));
      try { work(tx); } catch (e) { tx.abort(); reject(e instanceof Error ? e : new Error('indexeddb')); }
    });
  };

  /** The stored key, or null when this database has none yet. A malformed key record throws instead of being silently replaced. */
  const readKey = async (): Promise<CryptoKey | null> => {
    const rec = (await run('readonly', (s) => s.get(KEY_ID), KEYS)) as { id: string; key: unknown } | undefined;
    return rec === undefined ? null : checkedKey(rec.key);
  };
  /** The key for writing: the stored one, or a fresh one inserted only if still absent, so two tabs never end up with different keys. */
  const keyForWrite = async (): Promise<CryptoKey> => {
    const existing = await readKey();
    if (existing) return existing;
    const candidate = await generateFieldKey();
    let chosen: CryptoKey = candidate;
    let keyError: Error | null = null;
    try {
      await transact([KEYS], 'readwrite', (tx) => {
        const store = tx.objectStore(KEYS);
        const get = store.get(KEY_ID);
        get.onsuccess = () => {
          try {
            if (get.result === undefined) store.put({ id: KEY_ID, key: candidate });
            else chosen = checkedKey((get.result as { key: unknown }).key);
          } catch (e) { keyError = e instanceof Error ? e : new Error('field_key_invalid'); tx.abort(); }
        };
      });
    } catch (e) { throw keyError ?? e; }
    return chosen;
  };
  /** The key for reading sealed records. Absent key plus ciphertext is unrecoverable: fail closed, do not mint a replacement. */
  const keyForRead = async (): Promise<CryptoKey> => {
    const key = await readKey();
    if (!key) throw new Error('field_key_missing');
    return key;
  };

  /**
   * Replaces a plaintext record with its sealed form only if the stored record is still that same plaintext record, so a concurrent
   * update (another tab sealing a newer state, or a delete) is never overwritten or resurrected by migration.
   */
  const replaceLegacy = async (store: string, keyPathValue: string, stillSame: (cur: unknown) => boolean, sealed: Record<string, unknown>): Promise<void> => {
    await transact([store], 'readwrite', (tx) => {
      const s = tx.objectStore(store);
      const get = s.get(keyPathValue);
      get.onsuccess = () => { if (get.result !== undefined && fieldRecordKind(get.result) === 'legacy' && stillSame(get.result)) s.put(sealed); };
    });
  };
  const migrateAction = async (key: CryptoKey, a: FieldAction): Promise<void> => {
    const sealed = await sealFieldAction(key, actionContext(a.id), a);
    await replaceLegacy(STORE, a.id, (cur) => {
      const c = cur as FieldAction;
      return c.createdAt === a.createdAt && c.state === a.state && c.tries === a.tries;
    }, { id: a.id, ...sealed });
  };
  const migrateSnapshot = async (key: CryptoKey, snap: { key: string } & FieldSnapshot): Promise<void> => {
    const sealed = await sealFieldSnapshot(key, snapshotContext(snap.key), snap);
    await replaceLegacy(SNAP, snap.key, (cur) => (cur as FieldSnapshot).at === snap.at, { key: snap.key, ...sealed });
  };

  /** First use of this database in this page: every plaintext action and snapshot an older version left behind is sealed. */
  const sweepLegacy = (): Promise<void> => {
    if (sweptDbs.has(name)) return Promise.resolve();
    const running = sweeping.get(name);
    if (running) return running;
    const p = (async () => {
      const actions = (await run('readonly', (s) => s.getAll())) as unknown[];
      const snaps = (await run('readonly', (s) => s.getAll(), SNAP)) as unknown[];
      const legacyActions: FieldAction[] = [];
      for (const rec of actions) {
        const kind = fieldRecordKind(rec);
        if (kind === 'invalid') throw new Error('field_record_invalid');
        if (kind === 'legacy') legacyActions.push(legacyAction(rec));
      }
      const legacySnaps: ({ key: string } & FieldSnapshot)[] = [];
      for (const rec of snaps) {
        const kind = fieldRecordKind(rec);
        if (kind === 'invalid') throw new Error('field_record_invalid');
        if (kind === 'legacy') legacySnaps.push(legacySnapshot(rec));
      }
      if (legacyActions.length > 0 || legacySnaps.length > 0) {
        const key = await keyForWrite();
        for (const a of legacyActions) await migrateAction(key, a);
        for (const snap of legacySnaps) await migrateSnapshot(key, snap);
      }
      sweptDbs.add(name);
    })();
    sweeping.set(name, p);
    // A failed sweep is retried on the next use; the operation that needed it fails closed meanwhile.
    void p.then(() => sweeping.delete(name), () => sweeping.delete(name));
    return p;
  };

  return {
    getSnapshot: async (key) => {
      await sweepLegacy();
      const rec = (await run('readonly', (st) => st.get(key), SNAP)) as unknown;
      if (rec === undefined) return null;
      const kind = fieldRecordKind(rec);
      if (kind === 'invalid') throw new Error('field_record_invalid');
      if (kind === 'legacy') {
        const snap = legacySnapshot(rec);
        await migrateSnapshot(await keyForWrite(), snap);
        return { at: snap.at, data: snap.data };
      }
      return openFieldSnapshot(await keyForRead(), snapshotContext(key), rec);
    },
    putSnapshot: async (key, data, now = new Date()) => {
      await sweepLegacy();
      const sealed = await sealFieldSnapshot(await keyForWrite(), snapshotContext(key), { at: now.toISOString(), data });
      await run('readwrite', (st) => st.put({ key, ...sealed }), SNAP);
    },
    list: async () => {
      await sweepLegacy();
      const records = (await run('readonly', (s) => s.getAll())) as unknown[];
      const actions: FieldAction[] = [];
      let readKeyCache: CryptoKey | null = null;
      for (const rec of records) {
        const kind = fieldRecordKind(rec);
        if (kind === 'invalid') throw new Error('field_record_invalid');
        if (kind === 'legacy') {
          // Written in plaintext after the sweep (an older tab still open): read it once, seal it, never leave it behind.
          const a = legacyAction(rec);
          await migrateAction(await keyForWrite(), a);
          actions.push(a);
        } else {
          readKeyCache ??= await keyForRead();
          actions.push(await openFieldAction(readKeyCache, actionContext((rec as { id: string }).id), (rec as { id: string }).id, rec));
        }
      }
      return actions.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
    },
    put: async (a) => {
      await sweepLegacy();
      const sealed = await sealFieldAction(await keyForWrite(), actionContext(a.id), a);
      await run('readwrite', (s) => s.put({ id: a.id, ...sealed }));
    },
    remove: async (id) => { await run('readwrite', (s) => s.delete(id)); },
    clear: async () => {
      // Actions, snapshots and the key go in one transaction: nothing sealed can outlive the key, and no key outlives the data.
      await transact([STORE, SNAP, KEYS], 'readwrite', (tx) => {
        tx.objectStore(STORE).clear();
        tx.objectStore(SNAP).clear();
        tx.objectStore(KEYS).clear();
      });
    },
  };
}

/**
 * Removes every field database of this device, key included (sign-out, change of user). Databases this page opened are closed first so the
 * delete is not blocked by our own connection; databases() finds the rest where the browser supports listing them.
 */
export async function wipeFieldDatabases(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const listed = (await (indexedDB as IDBFactory & { databases?: () => Promise<{ name?: string }[]> }).databases?.().catch(() => [])) ?? [];
  const names = new Set<string>(knownDbNames);
  for (const d of listed) if ((d.name?.startsWith('sham-field-') || d.name?.startsWith('gsdn-field-'))) names.add(d.name);
  for (const name of names) {
    for (const db of openDbs.get(name) ?? []) db.close();
    openDbs.delete(name);
    knownDbNames.delete(name);
    sweptDbs.delete(name);
    sweeping.delete(name);
  }
  await Promise.all([...names].map((name) => new Promise<void>((resolve, reject) => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = () => resolve();
    // Blocked by a connection this page does not own: the delete stays pending and runs when that connection closes.
    r.onblocked = () => resolve();
    r.onerror = () => reject(r.error ?? new Error('indexeddb'));
  })));
}

let actionIdCounter = 0;
export const newActionId = (): string => {
  const webCrypto: Crypto | undefined = globalThis.crypto;
  if (webCrypto && typeof webCrypto.randomUUID === 'function') return webCrypto.randomUUID();
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    const bytes = webCrypto.getRandomValues(new Uint8Array(8));
    return `fa-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  }
  actionIdCounter += 1;
  return `fa-${Date.now().toString(36)}-${actionIdCounter.toString(36)}`;
};

export type EnqueueResult = { ok: true; action: FieldAction } | { ok: false; reason: 'queue_full' | 'too_large' };

/** Queues an action when the limits of the setting allow it (the queue size counts what still waits or needs attention; the photo size is the device limit). */
export async function enqueue(store: FieldStore, a: Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'>, limits: { max_queue: number; max_photo_mb: number }, now: () => Date = () => new Date()): Promise<EnqueueResult> {
  const open = (await store.list()).filter((x) => x.state !== 'done').length;
  if (open >= limits.max_queue) return { ok: false, reason: 'queue_full' };
  if (a.blob && a.blob.size > limits.max_photo_mb * 1024 * 1024) return { ok: false, reason: 'too_large' };
  const action: FieldAction = { ...a, id: newActionId(), createdAt: now().toISOString(), state: 'waiting', tries: 0 };
  await store.put(action);
  return { ok: true, action };
}

/** True while a snapshot is younger than the cache hours of the setting (an older one is not shown: stale data is worse than none for a site decision). */
export const snapshotFresh = (s: FieldSnapshot | null, cacheHours: number, now: Date = new Date()): boolean => !!s && now.getTime() - new Date(s.at).getTime() <= cacheHours * 3_600_000;

/** How many actions of this person still wait or need attention on this device (asked before sign-out, which wipes them). */
export async function fieldPendingCount(userId: string | undefined): Promise<number> {
  if (!userId || typeof indexedDB === 'undefined') return 0;
  try { return (await indexedDbStore(userId).list()).filter((a) => a.state !== 'done').length; } catch { return 0; }
}

/**
 * The per-user device key for the native encrypted-SQLite store
 * (lib/mobileSqliteStore.ts): the same non-extractable AES-256-GCM key, kept
 * in the same per-user key database, wiped with it on sign-out. `create`
 * mints it on first write; a read without a key fails closed instead of
 * minting a replacement that could never open the sealed records.
 */
export async function deviceFieldKey(userId: string, create: boolean): Promise<CryptoKey> {
  const name = `sham-field-${userId}`;
  knownDbNames.add(name);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(name, DB_VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' });
      if (!d.objectStoreNames.contains(SNAP)) d.createObjectStore(SNAP, { keyPath: 'key' });
      if (!d.objectStoreNames.contains(KEYS)) d.createObjectStore(KEYS, { keyPath: 'id' });
    };
    r.onsuccess = () => { trackDb(name, r.result); resolve(r.result); };
    r.onerror = () => reject(r.error ?? new Error('indexeddb'));
    r.onblocked = () => reject(new Error('indexeddb_blocked'));
  });
  const read = (): Promise<CryptoKey | null> => new Promise((resolve, reject) => {
    const tx = db.transaction(KEYS, 'readonly');
    const req = tx.objectStore(KEYS).get(KEY_ID);
    req.onsuccess = () => {
      const rec = req.result as { id: string; key: unknown } | undefined;
      try { resolve(rec === undefined ? null : checkedKey(rec.key)); } catch (e) { reject(e); }
    };
    req.onerror = () => reject(tx.error ?? new Error('indexeddb'));
  });
  const existing = await read();
  if (existing) return existing;
  if (!create) throw new Error('field_key_missing');
  const candidate = await generateFieldKey();
  let chosen: CryptoKey = candidate;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(KEYS, 'readwrite');
    const store = tx.objectStore(KEYS);
    const get = store.get(KEY_ID);
    get.onsuccess = () => {
      if (get.result === undefined) store.put({ id: KEY_ID, key: candidate });
      else {
        try { chosen = checkedKey((get.result as { key: unknown }).key); } catch (e) { reject(e); tx.abort(); }
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('indexeddb'));
    tx.onabort = () => reject(tx.error ?? new Error('indexeddb'));
  });
  return chosen;
}
