import { Controller, Get } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import { Auth } from "../auth/decorators";
import type { AuthContext } from "../auth/auth.types";
import { DbService } from "../db/db.service";
import { board, monthOf, type OnAirMonthRow, type OnAirRegion } from "./on-air-board.rules";

/**
 * On-Air board of the regions (contract tag `dashboard`, 0.15.896, no migration, read only). Needs dashboard.view; the regions are those
 * of the caller's sites view scope. A site is On-Air when its MS6 task is approved (as the monthly counter reads it); the month is that of the approved date.
 * Nothing is written and nothing runs on a timer.
 */
@Controller("dashboard")
export class OnAirBoardController {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  @Get("on-air-board")
  async get(@Auth() auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const scope = await this.access.regions("sites", "view");
    const today = (await this.db.tx.$queryRaw<{ today: string }[]>(Prisma.sql`SELECT cal_today()::text AS today`))[0]!.today;
    const thisMonth = monthOf(today);
    if (Array.isArray(scope) && scope.length === 0) return { available: false, as_of: today, month: thisMonth, items: [] };
    const where = scope === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${scope}::int[])`;
    const regions = (
      await this.db.tx.$queryRaw<{ region_id: number; code: string; name_en: string; name_ar: string | null; sites: bigint; on_air_total: bigint }[]>(Prisma.sql`
        SELECT r.id AS region_id, r.code, r.name_en, r.name_ar,
               count(s.id) AS sites,
               count(s.id) FILTER (WHERE EXISTS (
                 SELECT 1 FROM task_instances ti JOIN task_definitions td ON td.id = ti.task_def_id
                 WHERE ti.site_id = s.id AND td.code = 'MS6' AND ti.state::text = 'approved')) AS on_air_total
        FROM regions r
        LEFT JOIN sites s ON s.region_id = r.id AND s.is_active AND s.overall_status <> 'cancelled' ${where}
        WHERE ${scope === null ? Prisma.sql`true` : Prisma.sql`r.id = ANY(${scope}::int[])`}
        GROUP BY r.id, r.code, r.name_en, r.name_ar`)
    ).map((r): OnAirRegion => ({ ...r, sites: Number(r.sites), on_air_total: Number(r.on_air_total) }));
    const rows = (
      await this.db.tx.$queryRaw<{ region_id: number; month: string; n: bigint }[]>(Prisma.sql`
        SELECT s.region_id, to_char(ti.approved_date, 'YYYY-MM') AS month, count(DISTINCT s.id) AS n
        FROM task_instances ti
        JOIN task_definitions td ON td.id = ti.task_def_id
        JOIN sites s ON s.id = ti.site_id
        WHERE td.code = 'MS6' AND ti.state::text = 'approved' AND ti.approved_date IS NOT NULL
          AND s.is_active AND s.overall_status <> 'cancelled' ${where}
        GROUP BY 1, 2`)
    ).map((r): OnAirMonthRow => ({ region_id: r.region_id, month: r.month, n: Number(r.n) }));
    return { available: true, as_of: today, month: thisMonth, items: board(regions, rows, thisMonth) };
  }
}
