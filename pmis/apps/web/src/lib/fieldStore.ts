import { Capacitor } from '@capacitor/core';
import { indexedDbStore, memoryStore, type FieldStore } from './fieldOutbox';

/**
 * The one offline field store of this device: encrypted SQLite in the native
 * Android/iOS shell, encrypted IndexedDB on the web, memory only where
 * neither exists. The SQLite plugin loads on demand so the web bundle never
 * carries it.
 */
export async function fieldStoreFor(userId: string): Promise<FieldStore> {
  if (Capacitor.isNativePlatform()) {
    const { sqliteFieldStore } = await import('./mobileSqliteStore');
    return sqliteFieldStore(userId);
  }
  return typeof indexedDB === 'undefined' ? memoryStore() : indexedDbStore(userId);
}

/** How many actions still wait or need attention (asked before sign-out, which wipes them). */
export async function fieldPendingCountFor(userId: string | undefined): Promise<number> {
  if (!userId) return 0;
  try {
    const store = await fieldStoreFor(userId);
    return (await store.list()).filter((a) => a.state !== 'done').length;
  } catch {
    return 0;
  }
}
