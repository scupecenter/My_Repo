import type { QueryClient, QueryKey } from '@tanstack/react-query';

/** The optimistic-mutation snapshot: roll the cache back when the server refuses. */
export type Snap = { rollback: () => void };

/**
 * Hide the matching alerts at once, rolled back when the mutation
 * fails: the one optimistic alert removal the reassign and
 * act-on-behalf mutations duplicated.
 */
export async function hideAlerts<A>(
  qc: QueryClient,
  hide: (a: A) => boolean,
): Promise<Snap> {
  await qc.cancelQueries({ queryKey: ['alerts'] });
  const snaps = qc.getQueriesData<A[]>({ queryKey: ['alerts'] });
  snaps.forEach(([k, d]) => d && qc.setQueryData(k, d.filter((a) => !hide(a))));
  return { rollback: () => snaps.forEach(([k, d]) => qc.setQueryData(k, d)) };
}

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
