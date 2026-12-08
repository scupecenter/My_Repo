import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';

/** Number of weekly points of a sparkline. */
export const SPARK_POINTS = 12;
type Point = { date: string; actual_pct: number };

/**
 * GET /dashboard/sparklines (contract 0.15.804; dashboard item 10). The last 12 weekly points of the overall actual progress per day of the snapshot run
 * (`progress_snapshots`): the whole project (only for a caller with every region, as the Project Status snapshots) and one series per region the caller
 * may see. A region or date with no snapshot has no point. Plain read through the app role; the regions of dashboard.view apply.
 */
@Injectable()
export class DashboardSparklinesService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  async get(): Promise<Record<string, unknown>> {
    const regions = await this.access.requireRegions('dashboard', 'view');
    const rows = await this.db.tx.$queryRaw<{ region_id: number | null; is_global: boolean; d: string; actual_pct: string }[]>(Prisma.sql`
      SELECT region_id, is_global, d, actual_pct FROM (
        SELECT p.region_id, p.is_global, to_char(p.snapshot_date, 'YYYY-MM-DD') AS d, p.actual_pct::text AS actual_pct,
          row_number() OVER (PARTITION BY p.is_global, p.region_id ORDER BY p.snapshot_date DESC) AS rn
        FROM (SELECT DISTINCT ON (is_global, region_id, snapshot_date) * FROM progress_snapshots
              WHERE true ${regions === null ? Prisma.empty : Prisma.sql`AND NOT is_global AND region_id = ANY(${regions}::int[])`}
              ORDER BY is_global, region_id, snapshot_date, created_at DESC) p
      ) x WHERE rn <= ${SPARK_POINTS} ORDER BY region_id NULLS FIRST, d`);
    const byRegion = new Map<number, Point[]>();
    const project: Point[] = [];
    for (const r of rows) {
      const pt = { date: r.d, actual_pct: Number(r.actual_pct) };
      if (r.is_global) project.push(pt);
      else if (r.region_id !== null) byRegion.set(r.region_id, [...(byRegion.get(r.region_id) ?? []), pt]);
    }
    return { points: SPARK_POINTS, project: regions === null ? project : null, regions: [...byRegion.entries()].map(([region_id, pts]) => ({ region_id, points: pts })) };
  }
}
