import { useState } from 'react';

/**
 * Contract 0.15.10463 (migration 10463, C4-7): the one way to save a versioned record. The hook keeps the ETag of the last
 * read and sends it in If-Match; a 412 becomes a conflict with the current copy, and the draft is kept, never dropped.
 *
 * Transport-agnostic on purpose: the caller wires `load` and `save` to the API client (which returns the ETag of the last
 * read with the body, and sends If-Match on save). The sites editor already reads the ETag the server sets and sends it
 * back; every other editor wires the same two functions.
 */
export type VersionConflict = { current: string; status: 412 };
export type VersionedTransport<T> = {
  load: () => Promise<{ data: T; etag: string | null }>;
  save: (body: unknown, etag: string | null) => Promise<{ data: T; etag: string | null }>;
};

export function useVersionedSave<T>(transport: VersionedTransport<T>) {
  const [etag, setEtag] = useState<string | null>(null);
  const [conflict, setConflict] = useState<VersionConflict | null>(null);

  async function load(): Promise<T> {
    const res = await transport.load();
    setEtag(res.etag);
    setConflict(null);
    return res.data;
  }

  async function save(body: unknown): Promise<T | null> {
    try {
      const res = await transport.save(body, etag);
      setEtag(res.etag);
      setConflict(null);
      return res.data;
    } catch (e) {
      const err = e as { status?: number; code?: string };
      if (err.status === 412 || err.code === 'precondition_failed') {
        const current = await transport.load().catch((err) => { console.warn('versionedSave.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return null; });
        setConflict({ current: JSON.stringify(current?.data ?? null, null, 2), status: 412 });
        return null;
      }
      throw e;
    }
  }

  return { load, save, conflict, clearConflict: () => setConflict(null) };
}
