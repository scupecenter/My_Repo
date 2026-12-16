import { wipeFieldDatabases } from './fieldOutbox';
import { disableFieldWorker } from '@/api/fieldWorker';

/** Sign-out and change of user: the shell cache and every field database of this device go. */
export async function wipeFieldData(): Promise<void> {
  await disableFieldWorker().catch(() => undefined);
  await wipeFieldDatabases().catch(() => undefined);
}
