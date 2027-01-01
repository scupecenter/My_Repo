import { describe, expect, it, vi, beforeEach } from 'vitest';

const disableFieldWorker = vi.fn(async () => undefined);
const wipeFieldDatabases = vi.fn(async () => undefined);
const wipeSqliteFieldStores = vi.fn(async () => undefined);

vi.mock('@/api/fieldWorker', () => ({ disableFieldWorker: () => disableFieldWorker() }));
vi.mock('./fieldOutbox', () => ({ wipeFieldDatabases: () => wipeFieldDatabases() }));
vi.mock('./mobileSqliteStore', () => ({ wipeSqliteFieldStores: () => wipeSqliteFieldStores() }));

import { wipeFieldData } from './fieldPwa';

describe('wipeFieldData (P1 swallowed-error batch)', () => {
  beforeEach(() => {
    disableFieldWorker.mockReset().mockResolvedValue(undefined);
    wipeFieldDatabases.mockReset().mockResolvedValue(undefined);
    wipeSqliteFieldStores.mockReset().mockResolvedValue(undefined);
  });

  it('returns true when every wipe step succeeds', async () => {
    await expect(wipeFieldData()).resolves.toBe(true);
    expect(disableFieldWorker).toHaveBeenCalledOnce();
    expect(wipeFieldDatabases).toHaveBeenCalledOnce();
    expect(wipeSqliteFieldStores).toHaveBeenCalledOnce();
  });

  it('a failing step is logged, reported false, and does not stop the other steps', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    wipeFieldDatabases.mockRejectedValue(new Error('idb blocked'));
    await expect(wipeFieldData()).resolves.toBe(false);
    expect(disableFieldWorker).toHaveBeenCalledOnce();
    expect(wipeSqliteFieldStores).toHaveBeenCalledOnce();
    expect(err).toHaveBeenCalledWith('[field-wipe] databases failed:', 'Error');
    err.mockRestore();
  });
});
