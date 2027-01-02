import { describe, expect, it } from 'vitest';
import { ProblemException } from '../src/common/problem';
import type { StorageService } from '../src/documents/storage.service';
import { storeOwnedFile } from '../src/documents/store-owned-file';

/* The shared upload routine (file-record-panel step 3). Every source (document slot, snag photo, company document) goes through it; no database needed. */

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const EXE = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);

function fakeStorage() {
  const objects = new Map<string, Buffer>();
  const storage = { store: { put: async (k: string, b: Buffer) => { objects.set(k, b); }, remove: async (k: string) => { objects.delete(k); } } } as unknown as StorageService;
  return { storage, objects };
}

const sources = [
  { name: 'document slot', maxBytes: 1024 * 1024, message: 'The file is larger than the 1 MB this document allows.' },
  { name: 'snag photo', maxBytes: 512 * 1024, message: 'A photo may be 0.5 MB at most.' },
  { name: 'company document', maxBytes: 2 * 1024 * 1024, message: 'The file is larger than 2 MB.' },
];

describe.each(sources)('storeOwnedFile for a $name', (src) => {
  const rules = { maxBytes: src.maxBytes, maxMessage: src.message };
  it('stores the object, hands the database write its key, size and hash', async () => {
    const { storage, objects } = fakeStorage();
    const meta = await storeOwnedFile(storage, { buffer: PNG, originalname: 'a.png' }, rules, async (m) => m);
    expect(objects.has(meta.storage_key)).toBe(true);
    expect(meta.size_bytes).toBe(PNG.length);
    expect(meta.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it('refuses a file over the size, before anything is stored', async () => {
    const { storage, objects } = fakeStorage();
    const big = Buffer.concat([PNG, Buffer.alloc(src.maxBytes)]);
    await expect(storeOwnedFile(storage, { buffer: big, originalname: 'a.png' }, rules, async () => 1)).rejects.toMatchObject({ status: 413 });
    expect(objects.size).toBe(0);
  });
  it('refuses a program by its bytes (422 file_rejected)', async () => {
    const { storage, objects } = fakeStorage();
    await expect(storeOwnedFile(storage, { buffer: EXE, originalname: 'a.png' }, rules, async () => 1)).rejects.toBeInstanceOf(ProblemException);
    expect(objects.size).toBe(0);
  });
  it('runs the source rule before storing', async () => {
    const { storage, objects } = fakeStorage();
    const validate = () => { throw new ProblemException(422, 'file_rejected', { detail: 'no' }); };
    await expect(storeOwnedFile(storage, { buffer: PNG, originalname: 'a.png' }, { ...rules, validate }, async () => 1)).rejects.toMatchObject({ status: 422 });
    expect(objects.size).toBe(0);
  });
  it('removes the stored object when the database write fails', async () => {
    const { storage, objects } = fakeStorage();
    await expect(storeOwnedFile(storage, { buffer: PNG, originalname: 'a.png' }, rules, async () => { throw new Error('db'); })).rejects.toThrow('db');
    expect(objects.size).toBe(0);
  });
});
