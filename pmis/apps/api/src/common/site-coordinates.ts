import { Prisma } from '../generated/prisma/client';

/**
 * FEAT-04: valid coordinates are decided by the map.territory setting through
 * the SQL helper site_has_coordinates(lat, lon) — the same rule the map, the
 * sites list filter and the missing-coordinates filter use. Changing the
 * territory in Settings > Screens > Map changes this rule with no code change.
 */
export const HAS_COORDINATES = Prisma.sql`public.site_has_coordinates(s.latitude::double precision, s.longitude::double precision)`;
