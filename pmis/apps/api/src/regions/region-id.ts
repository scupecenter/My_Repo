import { problems } from '../common/problem';

/**
 * Gap 32: a region id in a query string. The format is one or two digits; whether it is a region is read from the `regions` table, so a region added in Lists (N-109) works with no code change.
 * Replaces the literal 1 to 7 that lived in the dashboard curve and the capacity plan.
 * The caller passes its own rows lookup (the raw query stays in the counted caller files, ratchet).
 */
export async function requireRegionId(find: (id: number) => Promise<unknown[]>, raw: string): Promise<number> {
  const bad = () => problems.validation([{ path: '/region_id', code: 'invalid', message: 'region_id is the id of a region.' }]);
  if (!/^[0-9]{1,2}$/.test(raw)) throw bad();
  const id = Number(raw);
  const rows = await find(id);
  if (rows.length === 0) throw bad();
  return id;
}
