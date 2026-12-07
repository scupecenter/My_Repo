import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * UX-3: the one way to update a cached list before the server answers. Cancels reads in flight for the key, applies `fn` to the cached data
 * and returns the function that puts the old data back (for `onError`, or for an Undo that runs before the server answered).
 * Nothing is changed when the key has no data yet.
 */
export async function optimisticPatch<T>(qc: QueryClient, key: QueryKey, fn: (data: T) => T): Promise<() => void> {
  await qc.cancelQueries({ queryKey: key });
  const before = qc.getQueryData<T>(key);
  if (before === undefined) return () => {};
  qc.setQueryData<T>(key, fn(before));
  return () => qc.setQueryData<T>(key, before);
}

/** How long an Undo notice stays: the same 8 seconds as the register edit undo. */
export const UNDO_MS = 8000;
