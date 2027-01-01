import { describe, expect, it, vi } from 'vitest';
import { DataResetArchiveService } from '../src/settings/data-reset-archive.service';

// P1 swallowed-error batch: purgeDue must fail closed. An archive whose stored
// object could not be removed stays due for retry and is never marked purged.
function makeService(remove: () => Promise<void>) {
  const executeRaw = vi.fn(async () => 1);
  const db = {
    tx: {
      $queryRaw: vi.fn(async () => [{ r: [{ archive_id: 'a1', storage_key: 'k1' }] }]),
      $executeRaw: executeRaw,
    },
  };
  const storage = { store: { remove: vi.fn(remove) } };
  const svc = new DataResetArchiveService(
    db as never,
    {} as never,
    storage as never,
    {} as never,
  );
  return { svc, executeRaw, storage };
}

describe('DataResetArchiveService.purgeDue', () => {
  it('marks purged only after the object is removed', async () => {
    const { svc, executeRaw, storage } = makeService(async () => undefined);
    await svc.purgeDue();
    expect(storage.store.remove).toHaveBeenCalledWith('k1');
    expect(executeRaw).toHaveBeenCalledOnce();
  });

  it('does not mark purged when removal fails (fail closed, retried next run)', async () => {
    const { svc, executeRaw } = makeService(async () => {
      throw new Error('storage down');
    });
    await svc.purgeDue();
    expect(executeRaw).not.toHaveBeenCalled();
  });
});
