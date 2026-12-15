import type { QueryClient } from '@tanstack/react-query';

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
