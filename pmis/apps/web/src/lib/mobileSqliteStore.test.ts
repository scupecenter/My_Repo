import { webcrypto } from 'node:crypto';
import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FieldAction } from './fieldOutbox';

// The native SQLCipher plugin, faked at the seam: an in-memory key/value map
// that records how the store was opened. The sealing under test is real.
const fake = vi.hoisted(() => ({
  rows: new Map<string, string>(),
  opens: [] as Record<string, unknown>[],
  deleted: [] as string[],
}));
vi.mock('@capgo/capacitor-data-storage-sqlite', () => ({
  CapgoCapacitorDataStorageSqlite: {
    openStore: async (options: Record<string, unknown>) => { fake.opens.push(options); },
    get: async ({ key }: { key: string }) => ({ value: fake.rows.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => { fake.rows.set(key, value); },
    remove: async ({ key }: { key: string }) => { fake.rows.delete(key); },
    clear: async () => { fake.rows.clear(); },
    keys: async () => ({ keys: [...fake.rows.keys()] }),
    deleteStore: async ({ database }: { database: string }) => { fake.deleted.push(database); fake.rows.clear(); },
  },
}));

import { sqliteFieldDbName, sqliteFieldStore, wipeSqliteFieldStores } from './mobileSqliteStore';

beforeAll(() => { vi.stubGlobal('crypto', webcrypto); });
afterAll(() => { vi.unstubAllGlobals(); });

const action = (): FieldAction => ({
  id: 'action-1', kind: 'record_create', groupId: 'g1', label: 'Secret label',
  createdAt: '2026-12-23T10:00:00.000Z', state: 'waiting', tries: 0,
  payload: { note: 'secret-answer' },
});

describe('encrypted SQLite field store (native shell)', () => {
  it('opens a per-user SQLCipher store and round-trips sealed records only', async () => {
    const store = sqliteFieldStore('user-31');
    await store.put(action());
    await store.putSnapshot('tasks', { note: 'secret-snapshot' });

    expect(fake.opens.length).toBeGreaterThan(0);
    for (const open of fake.opens) {
      expect(open).toMatchObject({ table: 'records', encrypted: true, mode: 'secret' });
      expect(String(open.database)).toMatch(/^sham-field-[0-9a-f]{32}$/);
      expect(String(open.database)).not.toContain('user-31');
    }
    const stored = [...fake.rows.values()].join('\n');
    for (const secret of ['secret-answer', 'secret-snapshot', 'Secret label']) {
      expect(stored).not.toContain(secret);
    }
    expect(await store.list()).toMatchObject([{ id: 'action-1', payload: { note: 'secret-answer' } }]);
    expect((await store.getSnapshot('tasks'))?.data).toEqual({ note: 'secret-snapshot' });

    await store.remove('action-1');
    expect(await store.list()).toEqual([]);
  });

  it('names databases by user hash and wipes them on sign-out', async () => {
    const name = await sqliteFieldDbName('user-31');
    expect(name).toMatch(/^sham-field-[0-9a-f]{32}$/);
    expect(await sqliteFieldDbName('user-32')).not.toBe(name);
    await wipeSqliteFieldStores();
    expect(fake.deleted).toContain(name);
  });
});
