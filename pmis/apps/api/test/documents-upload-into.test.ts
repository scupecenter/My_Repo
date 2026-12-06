import { describe, expect, it } from 'vitest';
import { DocumentsService } from '../src/documents/documents.service';

/* uploadInto on the shared routine (file-record-panel step 3): slot rules, order of the checks and cleanup. No database: db, storage and geo are stubs. */

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const EXE = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);

function make(opts: { attachFails?: boolean; photoRules?: { formats: string[] | null; maxMb: number | null } } = {}) {
  const objects = new Map<string, Buffer>();
  const calls: string[] = [];
  const db = { tx: { $executeRaw: async () => 1, $queryRaw: async () => { calls.push('attach'); if (opts.attachFails) throw new Error('db'); return [{ r: { file_id: 'f1' } }]; } } };
  const storage = { store: { put: async (k: string, b: Buffer) => { calls.push('put'); objects.set(k, b); }, remove: async (k: string) => { objects.delete(k); } } };
  const geo = { record: async () => { calls.push('geo'); } };
  const svc = new (DocumentsService as unknown as new (...a: unknown[]) => DocumentsService)(db, {}, {}, storage, geo);
  (svc as unknown as { photoRules: () => unknown }).photoRules = async () => opts.photoRules ?? { formats: null, maxMb: null };
  return { svc, objects, calls };
}

const owner = { kind: 'task', key: 't1', site_code: 'S1', name_code: 'T1', can_upload: true, closed_detail: null } as never;
const slot = (o: Record<string, unknown> = {}) => ({ id: 's1', can_upload: true, status: 'open', kind: 'document', max_size_mb: 1, formats: ['PNG'], max_files: null, files: [], doc_code: 'D1', candidate_label: null, ...o }) as never;
const reload = async () => [{ id: 's1', files: [{ id: 'f1' }] }] as never;

describe('uploadInto', () => {
  it('stores a valid file and returns the new file', async () => {
    const { svc, objects, calls } = make();
    const dto = await svc.uploadInto(owner, slot(), { buffer: PNG, originalname: 'a.png' }, undefined, reload);
    expect(dto).toMatchObject({ id: 'f1' });
    expect(objects.size).toBe(1);
    expect(calls).toEqual(['put', 'attach', 'geo']);
  });
  it('refuses a holder who cannot upload before anything else', async () => {
    const { svc, calls } = make();
    await expect(svc.uploadInto(owner, slot({ can_upload: false, status: 'approved' }), { buffer: EXE, originalname: 'a.png' }, undefined, reload)).rejects.toMatchObject({ status: 409 });
    expect(calls).toEqual([]);
  });
  it('checks the slot size before the type', async () => {
    const { svc, objects } = make();
    const big = Buffer.concat([EXE, Buffer.alloc(1024 * 1024)]);
    await expect(svc.uploadInto(owner, slot(), { buffer: big, originalname: 'a.png' }, undefined, reload)).rejects.toMatchObject({ status: 413 });
    expect(objects.size).toBe(0);
  });
  it('refuses a program by type (422)', async () => {
    const { svc, objects } = make();
    await expect(svc.uploadInto(owner, slot(), { buffer: EXE, originalname: 'a.png' }, undefined, reload)).rejects.toMatchObject({ status: 422 });
    expect(objects.size).toBe(0);
  });
  it('refuses a format the slot does not allow', async () => {
    const { svc, objects } = make();
    await expect(svc.uploadInto(owner, slot({ formats: ['PDF'] }), { buffer: PNG, originalname: 'a.png' }, undefined, reload)).rejects.toMatchObject({ status: 422 });
    expect(objects.size).toBe(0);
  });
  it('applies the photo rules of a photo slot (format, then size)', async () => {
    const a = make({ photoRules: { formats: ['JPG'], maxMb: null } });
    await expect(a.svc.uploadInto(owner, slot({ kind: 'photo' }), { buffer: PNG, originalname: 'a.png' }, undefined, reload)).rejects.toMatchObject({ status: 422 });
    expect(a.objects.size).toBe(0);
  });
  it('refuses a file over the slot count unless it replaces one', async () => {
    const full = slot({ max_files: 1, files: [{ is_current: true }] });
    const a = make();
    await expect(a.svc.uploadInto(owner, full, { buffer: PNG, originalname: 'a.png' }, undefined, reload)).rejects.toMatchObject({ status: 422 });
    expect(a.objects.size).toBe(0);
    const b = make();
    await b.svc.uploadInto(owner, full, { buffer: PNG, originalname: 'a.png' }, { replaces_file_group_id: '11111111-1111-4111-8111-111111111111' }, reload);
    expect(b.objects.size).toBe(1);
  });
  it('removes the stored object when the database write fails', async () => {
    const { svc, objects } = make({ attachFails: true });
    await expect(svc.uploadInto(owner, slot(), { buffer: PNG, originalname: 'a.png' }, undefined, reload)).rejects.toThrow();
    expect(objects.size).toBe(0);
  });
});
