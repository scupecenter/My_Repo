import { webcrypto } from 'node:crypto';
import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  fieldRecordKind, generateFieldKey, openFieldAction, openFieldSnapshot, sealFieldAction, sealFieldSnapshot, type FieldAction,
} from './fieldOutbox';

// jsdom does not promise WebCrypto: the tests use Node's, the same AES-GCM the browser provides in a secure context.
beforeAll(() => {
  vi.stubGlobal('crypto', webcrypto);
  if (typeof TextEncoder === 'undefined') vi.stubGlobal('TextEncoder', NodeTextEncoder);
  if (typeof TextDecoder === 'undefined') vi.stubGlobal('TextDecoder', NodeTextDecoder);
});
afterAll(() => { vi.unstubAllGlobals(); });

const CTX = 'sham-field-user-1:actions:action-1:v1';
const action = (): FieldAction => ({
  id: 'action-1', kind: 'form_submit', snagId: 'form:action-1', snagLabel: 'Site form', createdAt: '2026-12-06T10:00:00.000Z',
  state: 'waiting', tries: 0, lat: 32.8966, lon: 13.1932, capturedAt: '2026-12-06T09:59:00.000Z',
  answers: { note: 'secret-answer' }, signature: 'data:image/png;base64,secret-signature', signerName: 'Secret Signer',
  payload: { token: 'secret-payload' }, blob: new Blob(['secret-photo-bytes'], { type: 'image/jpeg' }), fileName: 'secret-photo.jpg',
});

const asText = (buf: ArrayBuffer) => new TextDecoder('utf-8', { fatal: false }).decode(buf);
const blobText = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result as string);
  r.onerror = () => reject(r.error ?? new Error('read'));
  r.readAsText(blob);
});

describe('field outbox encryption at rest', () => {
  it('seals photo, GPS, signature, answers and payload, and opens them back unchanged', async () => {
    const key = await generateFieldKey();
    const sealed = await sealFieldAction(key, CTX, action());
    expect(fieldRecordKind(sealed)).toBe('encrypted');
    expect(sealed.iv.byteLength).toBe(12);
    const stored = asText(sealed.ct);
    for (const secret of ['secret-answer', 'secret-signature', 'Secret Signer', 'secret-payload', 'secret-photo', '32.8966', '13.1932']) {
      expect(stored).not.toContain(secret);
    }
    const opened = await openFieldAction(key, CTX, 'action-1', sealed);
    expect(opened).toMatchObject({
      id: 'action-1', kind: 'form_submit', state: 'waiting', tries: 0, lat: 32.8966, lon: 13.1932,
      answers: { note: 'secret-answer' }, signature: 'data:image/png;base64,secret-signature', signerName: 'Secret Signer',
      payload: { token: 'secret-payload' }, fileName: 'secret-photo.jpg',
    });
    expect(opened.blob?.type).toBe('image/jpeg');
    expect(opened.blob && await blobText(opened.blob)).toBe('secret-photo-bytes');
  });

  it('uses a fresh IV per record and a non-extractable key', async () => {
    const key = await generateFieldKey();
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
    const a = await sealFieldAction(key, CTX, action());
    const b = await sealFieldAction(key, CTX, action());
    expect(Array.from(a.iv)).not.toEqual(Array.from(b.iv));
    expect(asText(a.ct)).not.toBe(asText(b.ct));
  });

  it('fails closed on a tampered ciphertext, the wrong key, another record, and a malformed envelope', async () => {
    const key = await generateFieldKey();
    const sealed = await sealFieldAction(key, CTX, action());
    const tampered = { ...sealed, ct: sealed.ct.slice(0) };
    const bytes = new Uint8Array(tampered.ct);
    bytes[bytes.byteLength - 1] = (bytes[bytes.byteLength - 1] ?? 0) ^ 1;
    await expect(openFieldAction(key, CTX, 'action-1', tampered)).rejects.toThrow('field_decrypt_failed');
    await expect(openFieldAction(await generateFieldKey(), CTX, 'action-1', sealed)).rejects.toThrow('field_decrypt_failed');
    // the context is authenticated: the same ciphertext under another action id does not open
    await expect(openFieldAction(key, 'sham-field-user-1:actions:action-2:v1', 'action-2', sealed)).rejects.toThrow('field_decrypt_failed');
    await expect(openFieldAction(key, CTX, 'action-1', { enc: 1, iv: new Uint8Array(3), ct: new ArrayBuffer(32) })).rejects.toThrow('field_record_invalid');
  });

  it('seals snapshots and opens them back', async () => {
    const key = await generateFieldKey();
    const snap = { at: '2026-12-06T10:00:00.000Z', data: [{ title: 'secret-task', lat: 32.8966 }] };
    const sealed = await sealFieldSnapshot(key, 'sham-field-user-1:snapshots:my-tasks:v1', snap);
    expect(asText(sealed.ct)).not.toContain('secret-task');
    await expect(openFieldSnapshot(key, 'sham-field-user-1:snapshots:my-tasks:v1', sealed)).resolves.toEqual(snap);
    await expect(openFieldSnapshot(key, 'sham-field-user-1:snapshots:snags:v1', sealed)).rejects.toThrow('field_decrypt_failed');
  });

  it('tells plaintext records of older versions from sealed and from corrupt ones', () => {
    expect(fieldRecordKind({ id: 'a', kind: 'snag_photo', createdAt: '2026-12-06T10:00:00.000Z', state: 'waiting', tries: 0 })).toBe('legacy');
    expect(fieldRecordKind({ key: 'my-tasks', at: '2026-12-06T10:00:00.000Z', data: [] })).toBe('legacy');
    expect(fieldRecordKind({ enc: 2, iv: new Uint8Array(12), ct: new ArrayBuffer(32) })).toBe('invalid');
    expect(fieldRecordKind({ enc: 1, iv: 'not-bytes', ct: new ArrayBuffer(32) })).toBe('invalid');
    expect(fieldRecordKind(null)).toBe('invalid');
    expect(fieldRecordKind('action-1')).toBe('invalid');
  });
});
