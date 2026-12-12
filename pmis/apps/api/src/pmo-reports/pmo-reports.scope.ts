import { z } from 'zod';
import { problems } from '../common/problem';
import { parse } from '../common/zod';

const scopeQuery = z.object({
  region_id: z.coerce.number().int().min(1).max(99).optional(),
  as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export interface PmoScope {
  regionId?: number;
  asOf: string;
}

/** The shared scope of every PMO report read: one region (or all the caller's regions) and one as-of date. */
export function parsePmoScope(raw: unknown): PmoScope {
  const q = parse(scopeQuery, raw ?? {});
  const asOf = q.as_of ?? new Date().toISOString().slice(0, 10);
  if (Number.isNaN(Date.parse(`${asOf}T00:00:00Z`)) || new Date(`${asOf}T00:00:00Z`).toISOString().slice(0, 10) !== asOf) {
    throw problems.validation([{ path: '/as_of', code: 'invalid', message: 'as_of is a date, YYYY-MM-DD.' }]);
  }
  return { ...(q.region_id !== undefined ? { regionId: q.region_id } : {}), asOf };
}
