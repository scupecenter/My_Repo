import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';

/** Colour of a group by its share of completed SLA clocks within the maximum (spec G-D11): green from 90 %, amber from 70 %, red below. Returned in `rules`. */
export const GREEN_FROM_PCT = 90;
export const AMBER_FROM_PCT = 70;

export interface SlaRow {
  key: string; name_en: string; name_ar: string | null; count: number; avg: number | null; median: number | null; p85: number | null; p90: number | null; max: number | null;
  within: number; within_pct: number | null; over: number; open_over: number; colour: 'green' | 'amber' | 'red' | null;
}

/**
 * SLA statistics (DB-10, gap G-D11): per step, contractor and region, the completed SLA clocks (approved tasks with elapsed working days and a rule maximum):
 * Count, Avg, median, P85, P90, max, Within Max %, Over Max, and the open tasks already past their due date. Read only, no table. The caller's own regions apply;
 * the contractor split needs the contractors view. Working days are the stored `sla_elapsed_wd` (rules.md section 3), so the numbers match the task SLA.
 */
@Injectable()
export class DashboardSlaService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private colour(pct: number | null): SlaRow['colour'] {
    if (pct === null) return null;
    return pct >= GREEN_FROM_PCT ? 'green' : pct >= AMBER_FROM_PCT ? 'amber' : 'red';
  }

  private async group(keyExpr: Prisma.Sql, nameEn: Prisma.Sql, nameAr: Prisma.Sql, joins: Prisma.Sql, extra: Prisma.Sql, order: Prisma.Sql): Promise<SlaRow[]> {
    const rows = await this.db.tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT ${keyExpr} AS key, ${nameEn} AS name_en, ${nameAr} AS name_ar,
        count(*) FILTER (WHERE t.state::text = 'approved' AND t.sla_elapsed_wd IS NOT NULL AND r.max_working_days IS NOT NULL)::int AS count,
        round(avg(t.sla_elapsed_wd) FILTER (WHERE t.state::text = 'approved' AND r.max_working_days IS NOT NULL), 1)::float AS avg,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY t.sla_elapsed_wd) FILTER (WHERE t.state::text = 'approved' AND r.max_working_days IS NOT NULL)::float AS median,
        percentile_cont(0.85) WITHIN GROUP (ORDER BY t.sla_elapsed_wd) FILTER (WHERE t.state::text = 'approved' AND r.max_working_days IS NOT NULL)::float AS p85,
        percentile_cont(0.9) WITHIN GROUP (ORDER BY t.sla_elapsed_wd) FILTER (WHERE t.state::text = 'approved' AND r.max_working_days IS NOT NULL)::float AS p90,
        max(t.sla_elapsed_wd) FILTER (WHERE t.state::text = 'approved' AND r.max_working_days IS NOT NULL)::int AS max,
        count(*) FILTER (WHERE t.state::text = 'approved' AND t.sla_elapsed_wd <= r.max_working_days)::int AS within,
        count(*) FILTER (WHERE t.state::text = 'approved' AND t.sla_elapsed_wd > r.max_working_days)::int AS over,
        count(*) FILTER (WHERE t.state::text NOT IN ('approved', 'locked', 'na', 'skipped') AND NOT t.is_na AND t.sla_start_date IS NOT NULL AND t.due_date < CURRENT_DATE)::int AS open_over
      FROM task_instances t
      JOIN sites s ON s.id = t.site_id
      JOIN task_definitions td ON td.id = t.task_def_id
      LEFT JOIN sla_rules r ON r.id = t.sla_rule_id
      ${joins}
      WHERE s.is_active AND s.overall_status::text <> 'cancelled' ${extra}
      GROUP BY 1, 2, 3 HAVING count(*) FILTER (WHERE t.state::text = 'approved' AND t.sla_elapsed_wd IS NOT NULL AND r.max_working_days IS NOT NULL) > 0
        OR count(*) FILTER (WHERE t.state::text NOT IN ('approved', 'locked', 'na', 'skipped') AND NOT t.is_na AND t.sla_start_date IS NOT NULL AND t.due_date < CURRENT_DATE) > 0
      ORDER BY ${order}`);
    return rows.map((x) => {
      const count = Number(x.count);
      const within = Number(x.within);
      const pct = count > 0 ? Math.round((within * 1000) / count) / 10 : null;
      const n = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10);
      return { key: String(x.key), name_en: String(x.name_en), name_ar: (x.name_ar as string | null) ?? null, count, avg: n(x.avg), median: n(x.median), p85: n(x.p85), p90: n(x.p90),
        max: x.max === null ? null : Number(x.max), within, within_pct: pct, over: Number(x.over), open_over: Number(x.open_over), colour: this.colour(pct) };
    });
  }

  async get() {
    const dash = await this.access.requireRegions('dashboard', 'view');
    const reg = dash === null ? Prisma.empty : Prisma.sql` AND s.region_id = ANY(${dash}::int[])`;
    const steps = await this.group(Prisma.sql`td.code`, Prisma.sql`min(td.name_en)`, Prisma.sql`min(td.name_ar)`, Prisma.empty, reg, Prisma.sql`td.code`);
    const regions = await this.group(Prisma.sql`rg.code`, Prisma.sql`min(rg.name_en)`, Prisma.sql`min(rg.name_ar)`, Prisma.sql`JOIN regions rg ON rg.id = s.region_id`, reg, Prisma.sql`rg.code`);
    const con = await this.access.regions('contractors', 'view');
    const contractors = con === null || con.length > 0
      ? await this.group(Prisma.sql`ep.name`, Prisma.sql`min(ep.name)`, Prisma.sql`NULL`, Prisma.sql`JOIN external_parties ep ON ep.id = t.external_party_id`, reg, Prisma.sql`ep.name`)
      : [];
    return { rules: { green_from_pct: GREEN_FROM_PCT, amber_from_pct: AMBER_FROM_PCT }, steps, contractors, regions };
  }
}
