import { createHash } from 'node:crypto';
import { ProblemException } from '../common/problem';
import { sniff, type SniffResult } from './sniff';
import { StorageService, newObjectKey } from './storage.service';

export type SniffedOk = Extract<SniffResult, { ok: true }>;

export interface StoreRules {
  /** Largest accepted size in bytes; the 413 body names max_size_mb. */
  maxBytes: number;
  maxMessage: string;
  /** Extra checks after the type sniff and before any byte is stored. Throw a ProblemException to refuse. */
  validate?: (sn: SniffedOk) => void | Promise<void>;
}

export interface StoredFileMeta {
  storage_key: string;
  mime_type: string;
  ext: string;
  size_bytes: number;
  sha256: string;
}

/**
 * The one routine every upload source uses to put a file into the store: size, type sniff, source rules, put (the store scans and
 * encrypts), then the source's own database write. If that write fails, the stored object is removed again.
 */
export async function storeOwnedFile<T>(
  storage: StorageService,
  file: { buffer: Buffer; originalname: string },
  rules: StoreRules,
  attach: (meta: StoredFileMeta, sn: SniffedOk) => Promise<T>,
): Promise<T> {
  if (file.buffer.length > rules.maxBytes) {
    throw new ProblemException(413, 'file_too_large', { detail: rules.maxMessage, extra: { max_size_mb: rules.maxBytes / 1024 / 1024 } });
  }
  const sn = sniff(file.buffer, file.originalname);
  if (!sn.ok) throw new ProblemException(422, 'file_rejected', { detail: sn.detail, extra: { reason: sn.reason }, errors: [{ path: '/file', code: sn.reason, message: sn.detail }] });
  if (rules.validate) await rules.validate(sn);
  const key = newObjectKey('docs');
  await storage.store.put(key, file.buffer);
  try {
    return await attach({ storage_key: key, mime_type: sn.mime, ext: sn.ext, size_bytes: file.buffer.length, sha256: createHash('sha256').update(file.buffer).digest('hex') }, sn);
  } catch (e) {
    await storage.store.remove(key).catch((err: unknown) => { console.warn('[p1] swallowed error in store-owned-file.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    throw e;
  }
}
