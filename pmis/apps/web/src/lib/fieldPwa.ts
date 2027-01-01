import { wipeFieldDatabases } from './fieldOutbox';
import { disableFieldWorker } from '@/api/fieldWorker';

/** Sign-out and change of user: the shell cache and every field database of this device go. */
export async function wipeFieldData(): Promise<boolean> {
  let ok = true;
  const step = async (name: string, run: () => Promise<void>): Promise<void> => {
    try { await run(); } catch (err) { ok = false; console.error(`[field-wipe] ${name} failed:`, err instanceof Error ? err.name : 'unknown'); }
  };
  await step('worker', () => disableFieldWorker());
  await step('databases', () => wipeFieldDatabases());
  // Native shell: the encrypted SQLite field databases go too.
  const { wipeSqliteFieldStores } = await import('./mobileSqliteStore').catch((err: unknown) => { ok = false; console.error('[field-wipe] sqlite module load failed:', err instanceof Error ? err.name : 'unknown'); return { wipeSqliteFieldStores: async () => undefined }; });
  await step('sqlite', () => wipeSqliteFieldStores());
  return ok;
}
