import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { indexedDbStore, type FieldAction } from './fieldOutbox';

beforeAll(() => {
  vi.stubGlobal('crypto', webcrypto);
  if (typeof TextEncoder === 'undefined') vi.stubGlobal('TextEncoder', NodeTextEncoder);
  if (typeof TextDecoder === 'undefined') vi.stubGlobal('TextDecoder', NodeTextDecoder);
});
afterAll(() => { vi.unstubAllGlobals(); });

const plainAction = (id: string): FieldAction => ({
  id, kind: 'form_submit', snagId: `form:${id}`, snagLabel: 'Site form', createdAt: '2026-12-06T10:00:00.000Z',
  state: 'waiting', tries: 0, capturedAt: '2026-12-06T09:59:00.000Z', answers: { note: `answer-${id}` },
});

const req = <T>(r: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const names = async (): Promise<string[]> => (await indexedDB.databases()).map((d) => d.name ?? '');

/** Builds a database of the older name at version 1 with the given stores and plain records. */
async function seedLegacy(user: string, stores: { actions?: FieldAction[]; snapshots?: { key: string; at: string; data: unknown }[] }): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(`gsdn-field-${user}`, 1);
    r.onupgradeneeded = () => {
      if (stores.actions) r.result.createObjectStore('actions', { keyPath: 'id' });
      if (stores.snapshots) r.result.createObjectStore('snapshots', { keyPath: 'key' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const used = [stores.actions ? 'actions' : '', stores.snapshots ? 'snapshots' : ''].filter(Boolean);
  const tx = db.transaction(used, 'readwrite');
  for (const a of stores.actions ?? []) tx.objectStore('actions').put(a);
  for (const s of stores.snapshots ?? []) tx.objectStore('snapshots').put(s);
  await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
  db.close();
}

describe('field outbox: move of the database of the older name', () => {
  it('copies actions and snapshots into the new database, keeps them readable, and deletes the older one', async () => {
    await seedLegacy('mig1', {
      actions: [plainAction('a1'), plainAction('a2')],
      snapshots: [{ key: 'my-tasks', at: '2026-12-06T10:00:00.000Z', data: { rows: [1, 2, 3] } }],
    });
    expect(await names()).toContain('gsdn-field-mig1');
    const store = indexedDbStore('mig1');
    const listed = await store.list();
    expect(listed.map((a) => a.id).sort()).toEqual(['a1', 'a2']);
    expect(listed.find((a) => a.id === 'a1')?.answers).toEqual({ note: 'answer-a1' });
    expect(await store.getSnapshot('my-tasks')).toEqual({ at: '2026-12-06T10:00:00.000Z', data: { rows: [1, 2, 3] } });
    const after = await names();
    expect(after).toContain('sham-field-mig1');
    expect(after).not.toContain('gsdn-field-mig1');
  });

  it('skips a store the older database does not have and still deletes it', async () => {
    await seedLegacy('mig2', { actions: [plainAction('b1')] });
    const store = indexedDbStore('mig2');
    expect((await store.list()).map((a) => a.id)).toEqual(['b1']);
    expect(await store.getSnapshot('my-tasks')).toBeNull();
    expect(await names()).not.toContain('gsdn-field-mig2');
  });

  it('resolves open after the attempt and opens normally when there is no older database', async () => {
    const store = indexedDbStore('mig3');
    expect(await store.list()).toEqual([]);
    expect(await names()).toContain('sham-field-mig3');
  });

  it('stores the copied records encrypted at rest, not as plain text', async () => {
    await seedLegacy('mig4', { actions: [plainAction('c1')] });
    await indexedDbStore('mig4').list();
    const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open('sham-field-mig4'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const rows = await req(db.transaction('actions').objectStore('actions').getAll());
    db.close();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).not.toContain('answer-c1');
  });
});
