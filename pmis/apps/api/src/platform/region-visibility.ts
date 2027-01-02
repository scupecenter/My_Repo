import { Prisma } from '../generated/prisma/client';
import type { AccessService } from '../access/access.service';

/**
 * The one region-visibility clause (jscpd wave 3): null when the
 * caller sees no region of the module, true for every region, else
 * global rows plus the caller's regions, exactly as finance controls
 * and materials flow each built it inline.
 */
export async function regionVisibility(access: AccessService, key: string, alias: string): Promise<Prisma.Sql | null> {
  const regs = await access.regions(key, 'view');
  if (regs !== null && regs.length === 0) return null;
  return regs === null ? Prisma.sql`true` : Prisma.sql`(${Prisma.raw(alias)}.is_global OR ${Prisma.raw(alias)}.region_id = ANY(${regs}::int[]))`;
}
