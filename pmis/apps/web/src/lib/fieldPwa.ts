import { wipeFieldDatabases } from './fieldOutbox';
import { disableFieldWorker } from '@/api/fieldWorker';

/** Sign-out and change of user: the shell cache and every field database of this device go. */
export async function wipeFieldData(): Promise<void> {
  await disableFieldWorker().catch(() => undefined);
  await wipeFieldDatabases().catch(() => undefined);
  // Native shell: the encrypted SQLite field databases go too.
  const { wipeSqliteFieldStores } = await import('./mobileSqliteStore').catch(() => ({ wipeSqliteFieldStores: async () => undefined }));
  await wipeSqliteFieldStores().catch(() => undefined);
}
