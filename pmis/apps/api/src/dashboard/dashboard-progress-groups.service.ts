import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { oneParam, type Query } from '../common/query';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';
import { dashboardParams } from './dashboard.service';
import { ProgressGroupsSettingsService } from './progress-groups-settings.service';
import { progressByGroup, varianceByGroup, type ProgressUnit, type VarianceUnit } from './dashboard-progress-groups.rules';

const GROUPS = ['region', 'contractor'] as const;
type Group = (typeof GROUPS)[number];

interface UnitRow {
  wd: number | null;
  group_key: string | null;
  group_name: string | null;
  site_id: string;
  milestone_code: string;
  baseline_date: string | null;
  actual_date: string | null;
}

/**
 * GET /dashboard/progress-groups (contract 0.15.950, R2-3): planned against earned progress per region or per contractor.
 * Read only, not audited. Scope: the caller's dashboard.view regions (and the optional region_id and phase filters of the
 * dashboard), nothing wider. Planned = the latest approved baseline date of each site and milestone (the same source as
 * the site pipeline); earned = the approved date of the milestone task. Contractor of a site = the party of its newest
 * Procurement record that names one (as the materials section of GET /dashboard/ops); sites without one are grouped
 * under an empty key. The arithmetic is in dashboard-progress-groups.rules.ts.
 */
@Injectable()
export class DashboardProgressGroupsService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly settings: ProgressGroupsSettingsService,
  ) {}

  async get(_auth: AuthContext, q: Query): Promise<Record<string, unknown>> {
    const { rows, group, refDate, scope, weights } = await this.load(q);
    const names = new Map<string, string>();
    const units: ProgressUnit[] = rows.map((r) => {
      const key = r.group_key ?? '';
      names.set(key, r.group_name ?? '');
      return { group_key: key, site_id: r.site_id, milestone_code: r.milestone_code, baseline_date: r.baseline_date, actual_date: r.actual_date };
    });
    const groups = progressByGroup(units, weights, refDate).map((g) => ({ ...g, name: names.get(g.group_key) ?? '' }));
    return { as_of: new Date().toISOString(), ref_date: refDate, group, scope_regions: scope, weighted: Object.keys(weights).length > 0, groups };
  }

  /**
   * GET /dashboard/baseline-variance (contract 0.15.951, R2-2): baseline against actual per group and milestone, with the
   * baseline version the dates come from and when it was approved (the snapshot taken at approval). Same scope, filters and
   * grouping as progress-groups; working days from the project calendar (cal_workdays_between, as the site pipeline).
   */
  async variance(_auth: AuthContext, q: Query): Promise<Record<string, unknown>> {
    const { rows, group, refDate, scope } = await this.load(q, true);
    const names = new Map<string, string>();
    const units: VarianceUnit[] = rows.flatMap((r) => {
      const key = r.group_key ?? '';
      names.set(key, r.group_name ?? '');
      return r.baseline_date === null ? [] : [{ group_key: key, site_id: r.site_id, milestone_code: r.milestone_code, baseline_date: r.baseline_date, actual_date: r.actual_date, wd: r.wd === null ? null : Number(r.wd) }];
    });
    const v = await this.db.tx.$queryRaw<{ version: number; label: string | null; approved_at: string | null }[]>(Prisma.sql`
      SELECT version, label, approved_at::text AS approved_at FROM baseline_versions WHERE status = 'approved' ORDER BY version DESC LIMIT 1`);
    const out = varianceByGroup(units, refDate);
    const keys = [...new Set(out.map((r) => r.group_key))];
    const groups = keys.map((k) => {
      const ms = out.filter((r) => r.group_key === k);
      const ach = ms.reduce((a, r) => a + r.achieved, 0);
      return {
        group_key: k,
        name: names.get(k) ?? '',
        units: ms.reduce((a, r) => a + r.units, 0),
        achieved: ach,
        on_time: ms.reduce((a, r) => a + r.on_time, 0),
        overdue_open: ms.reduce((a, r) => a + r.overdue_open, 0),
        milestones: ms.map(({ group_key: _g, ...rest }) => rest),
      };
    }).sort((a, b) => b.overdue_open - a.overdue_open || a.group_key.localeCompare(b.group_key));
    return {
      as_of: new Date().toISOString(), ref_date: refDate, group, scope_regions: scope,
      baseline: v[0] ? { version: v[0].version, label: v[0].label, approved_at: v[0].approved_at } : null,
      groups,
    };
  }

  private async load(q: Query, withWd = false) {
    const scope = await this.access.requireRegions('dashboard', 'view');
    const p = dashboardParams(q);
    await this.access.requireDashboardTab(p.view);
    const setting = await this.settings.read();
    const groupRaw = oneParam(q, 'group') ?? setting.group;
    if (!(GROUPS as readonly string[]).includes(groupRaw)) {
      throw problems.validation([{ path: '/group', code: 'invalid', message: 'group is region or contractor.' }]);
    }
    const group = groupRaw as Group;
    const refDate = p.ref_date ?? new Date().toISOString().slice(0, 10);
    const siteWhere = Prisma.sql`
      ${scope === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${scope}::int[])`}
      ${p.region_id ? Prisma.sql`AND s.region_id = ${p.region_id}` : Prisma.empty}
      ${p.project_phase && p.project_phase.length ? Prisma.sql`AND s.project_phase = ANY(${p.project_phase}::text[])` : Prisma.empty}`;
    const groupSql =
      group === 'region'
        ? Prisma.sql`s.region_id::text AS group_key, r.name_en AS group_name`
        : Prisma.sql`coalesce(pp.party_id::text, '') AS group_key, coalesce(ep.name, '') AS group_name`;
    const joins =
      group === 'region'
        ? Prisma.sql`JOIN regions r ON r.id = s.region_id`
        : Prisma.sql`LEFT JOIN LATERAL (SELECT p.party_id FROM procurement_records p
                       WHERE p.site_id = s.id AND p.party_id IS NOT NULL
                       ORDER BY p.po_wo_date DESC NULLS LAST, p.pr_date DESC NULLS LAST LIMIT 1) pp ON true
                     LEFT JOIN external_parties ep ON ep.id = pp.party_id`;
    const inner = Prisma.sql`
      SELECT ${groupSql}, s.id::text AS site_id, b.milestone_code,
             b.baseline_date::text AS baseline_date,
             (SELECT coalesce(ti.actual_date, ti.approved_date)::text
                FROM task_instances ti JOIN task_definitions td ON td.id = ti.task_def_id
               WHERE ti.site_id = s.id AND td.code = b.milestone_code AND ti.state::text = 'approved' AND NOT ti.is_na
               ORDER BY ti.approved_date DESC NULLS LAST LIMIT 1) AS actual_date
      FROM sites s
      ${joins}
      JOIN LATERAL (SELECT DISTINCT ON (be.milestone_code) be.milestone_code, be.baseline_date
                      FROM baseline_entries be JOIN baseline_versions bv ON bv.id = be.version_id AND bv.status = 'approved'
                     WHERE be.site_id = s.id AND be.baseline_date IS NOT NULL
                     ORDER BY be.milestone_code, bv.version DESC) b ON true
      WHERE s.is_active AND s.overall_status <> 'cancelled' ${siteWhere}`;
    // working days baseline -> actual (achieved) or baseline -> reference date (open and past its baseline); null otherwise
    const rows = withWd
      ? await this.db.tx.$queryRaw<UnitRow[]>(Prisma.sql`
          SELECT x.*, CASE WHEN x.actual_date IS NOT NULL OR x.baseline_date < ${refDate}
                           THEN cal_workdays_between(x.baseline_date::date, coalesce(x.actual_date, ${refDate})::date) END AS wd
          FROM (${inner}) x`)
      : (await this.db.tx.$queryRaw<UnitRow[]>(inner)).map((r) => ({ ...r, wd: null }));
    return { rows, group, refDate, scope, weights: setting.weights };
  }
}
