import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { oneParam, type Query } from '../common/query';
import { DbService } from '../db/db.service';
import { dashboardParams } from './dashboard.service';
import { varianceByGroup, type VarianceUnit } from './dashboard-progress-groups.rules';
import { ProgressGroupsSettingsService } from './progress-groups-settings.service';

type Baseline = { id: string; version: number; label: string | null; approved_at: string | null; captured_at: string | null; source: string };
type Unit = VarianceUnit & { site_code: string; group_name: string; group_name_ar: string | null };

/** R2-2: one existing baseline version, scoped before aggregation and drill-down. */
@Injectable()
export class DashboardBaselineVarianceService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly settings: ProgressGroupsSettingsService) {}

  async get(_auth: AuthContext, q: Query): Promise<Record<string, unknown>> {
    const scope = await this.access.requireRegions('dashboard', 'view');
    const p = dashboardParams(q);
    await this.access.requireDashboardTab(p.view);
    const group = oneParam(q, 'group') ?? (await this.settings.read()).group;
    const version = oneParam(q, 'baseline_version');
    const groupKey = oneParam(q, 'group_key');
    const milestone = oneParam(q, 'milestone_code');
    const pageText = oneParam(q, 'page') ?? '1';
    const invalid = (key: string, message: string): never => { throw problems.validation([{ path: `/${key}`, code: 'invalid', message }]); };
    if (!['region', 'contractor'].includes(group)) invalid('group', 'group is region or contractor.');
    if (version !== undefined && (!/^[1-9][0-9]{0,9}$/.test(version) || Number(version) > 2147483647)) invalid('baseline_version', 'A positive baseline version.');
    if (!/^[1-9][0-9]{0,6}$/.test(pageText)) invalid('page', 'A positive page number.');
    if (milestone !== undefined && !/^MS(?:[1-9]|10)$/.test(milestone)) invalid('milestone_code', 'A milestone MS1 to MS10.');
    if (groupKey !== undefined && groupKey.length > 100) invalid('group_key', 'At most 100 characters.');
    const page = Number(pageText);
    const refDate = p.ref_date ?? (await this.db.tx.$queryRaw<{ day: string }[]>`SELECT cal_today()::text AS day`)[0]!.day;
    const siteWhere = Prisma.sql`
      ${scope === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${scope}::int[])`}
      ${p.region_id ? Prisma.sql`AND s.region_id = ${p.region_id}` : Prisma.empty}
      ${p.project_phase?.length ? Prisma.sql`AND s.project_phase = ANY(${p.project_phase}::text[])` : Prisma.empty}`;
    // Only list versions containing a site the caller can see, except an empty approved snapshot
    // may be listed to all-regions readers. No draft labels or hidden-region version metadata.
    const versions = await this.db.tx.$queryRaw<Baseline[]>(Prisma.sql`
      SELECT bv.id::text, bv.version, bv.label, bv.approved_at::text AS approved_at,
        bv.variance_captured_at::text AS captured_at, bv.variance_capture_source AS source
      FROM baseline_versions bv
      WHERE bv.status IN ('approved', 'superseded') AND bv.variance_captured_at IS NOT NULL 
        AND (EXISTS (SELECT 1 FROM baseline_variance_snapshots e JOIN sites s ON s.id = e.site_id
          WHERE e.version_id = bv.id AND s.is_active AND s.overall_status <> 'cancelled' ${siteWhere})
          OR (${scope === null && !p.region_id && !p.project_phase?.length} AND NOT EXISTS (SELECT 1 FROM baseline_variance_snapshots be WHERE be.version_id = bv.id)))
      ORDER BY bv.version DESC`);
    const baseline = version === undefined ? versions[0] ?? null : versions.find((v) => v.version === Number(version));
    if (baseline === undefined) throw problems.notFound();
    let rows: Unit[] = [];
    if (baseline) {
      const groupSql = group === 'region'
        ? Prisma.sql`s.region_id::text AS group_key, r.name_en AS group_name, r.name_ar AS group_name_ar`
        : Prisma.sql`coalesce(pp.party_id::text, '') AS group_key, coalesce(ep.name, '') AS group_name, NULL::text AS group_name_ar`;
      const joins = group === 'region' ? Prisma.sql`JOIN regions r ON r.id = s.region_id` : Prisma.sql`
        LEFT JOIN LATERAL (SELECT pr.party_id FROM procurement_records pr WHERE pr.site_id = s.id AND pr.party_id IS NOT NULL
          ORDER BY pr.po_wo_date DESC NULLS LAST, pr.pr_date DESC NULLS LAST, pr.id LIMIT 1) pp ON true
        LEFT JOIN external_parties ep ON ep.id = pp.party_id`;
      rows = await this.db.tx.$queryRaw<Unit[]>(Prisma.sql`
        SELECT x.*, CASE WHEN x.actual_date IS NOT NULL OR x.baseline_date < ${refDate}
          THEN cal_workdays_between(x.baseline_date::date, coalesce(x.actual_date, ${refDate})::date) END AS wd
        FROM (SELECT ${groupSql}, s.id::text AS site_id, s.site_code,
          e.milestone_code AS milestone_code, e.baseline_date::text AS baseline_date,
          (SELECT coalesce(ti.actual_date, ti.approved_date)::text FROM task_instances ti
            JOIN task_definitions td ON td.id = ti.task_def_id
            WHERE ti.site_id = s.id AND td.code = e.milestone_code AND ti.state::text = 'approved' AND NOT ti.is_na
              AND coalesce(ti.actual_date, ti.approved_date) <= ${refDate}::date
            ORDER BY ti.approved_date DESC NULLS LAST, ti.id LIMIT 1) AS actual_date
          FROM baseline_versions bv JOIN baseline_variance_snapshots e ON e.version_id = bv.id
          JOIN sites s ON s.id = e.site_id ${joins}
          WHERE bv.id = ${baseline.id}::uuid AND e.baseline_date IS NOT NULL AND s.is_active AND s.overall_status <> 'cancelled' ${siteWhere}) x`);
      rows = rows.map((r) => ({ ...r, wd: r.wd === null ? null : Number(r.wd) }));
    }
    const aggregate = varianceByGroup(rows, refDate);
    const keys = [...new Set(aggregate.map((r) => r.group_key))];
    const groups = keys.map((key) => {
      const ms = aggregate.filter((r) => r.group_key === key);
      const name = rows.find((r) => r.group_key === key)!;
      return {
        group_key: key, name: name.group_name, name_ar: name.group_name_ar,
        units: ms.reduce((a, r) => a + r.units, 0), achieved: ms.reduce((a, r) => a + r.achieved, 0),
        on_time: ms.reduce((a, r) => a + r.on_time, 0), overdue_open: ms.reduce((a, r) => a + r.overdue_open, 0),
        milestones: ms.map((r) => ({ milestone_code: r.milestone_code, units: r.units, achieved: r.achieved, on_time: r.on_time, overdue_open: r.overdue_open, avg_variance_wd: r.avg_variance_wd, max_overdue_wd: r.max_overdue_wd })),
      };
    }).sort((a, b) => b.overdue_open - a.overdue_open || a.group_key.localeCompare(b.group_key));
    const overdue = groupKey === undefined || milestone === undefined ? [] : rows.filter((r) =>
      r.group_key === groupKey && r.milestone_code === milestone && r.actual_date === null && r.baseline_date < refDate)
      .sort((a, b) => (b.wd ?? 0) - (a.wd ?? 0) || a.site_code.localeCompare(b.site_code) || a.site_id.localeCompare(b.site_id));
    return {
      as_of: new Date().toISOString(), ref_date: refDate, group, scope_regions: scope, baseline: baseline ?? null, versions, groups,
      drilldown: { group_key: groupKey ?? null, milestone_code: milestone ?? null, page, page_size: 50, total: overdue.length,
        items: overdue.slice((page - 1) * 50, page * 50).map((r) => ({ site_id: r.site_id, site_code: r.site_code,
          milestone_code: r.milestone_code, baseline_date: r.baseline_date, overdue_wd: r.wd })) },
    };
  }
}
