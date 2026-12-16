import { Prisma } from '../generated/prisma/client';

/** Valid coordinates of a site on the map (OV-12, docs/spec/dashboard-kpis.md): inside these bounds, exclusive. */
export const MAP_BOUNDS = { latMin: 18, latMax: 34.5, lonMin: 8, lonMax: 26 } as const;

/** SQL test of valid coordinates on the columns of `sites` aliased `s` (the same rule as the map and `GET /sites?coordinates=`). */
export const HAS_COORDINATES = Prisma.sql`(s.latitude > ${MAP_BOUNDS.latMin} AND s.latitude < ${MAP_BOUNDS.latMax} AND s.longitude > ${MAP_BOUNDS.lonMin} AND s.longitude < ${MAP_BOUNDS.lonMax})`;
