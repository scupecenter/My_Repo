import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { oneParam, Query } from '../common/query';
import { DbService } from '../db/db.service';
import { DashboardService } from './dashboard.service';

type Json = Record<string, unknown>;
const DEFAULT_WEEKS = 12;
const MAX_WEEKS = 26;

/**
 * Contract 0.15.1190: the points of the progress curve (planned vs actual, the base of the weekly velocity and the forecast) computed when asked, from task
 * data, for the weeks ending today. The Project Status engine runs once per week with that week's reference date and with pmis.dash_no_manual on, so a
 * central item typed by hand (manual value or manual plan points) is left out and the weights of the rest are renormalised. Nothing is stored.
 * The source is the setting dashboard.curve_source: with `snapshots` the card keeps reading the frozen snapshots and this answers no points.
 * `tasks_reports` is task data plus the Site Daily Reports (register `site_daily_reports`, field actual_progress). Rule, per site and week: the latest approved
 * report up to the week date replaces the task-derived progress of that site when the report is dated after the last approved task date of the site (reports
 * fill the gap between task approvals); otherwise the task figure stays. The project figure moves by the mean difference over the sites in scope (each site
 * weighs the same). Each point says which source fed it (`tasks` or `tasks_reports`) and how many sites a report fed. Without the register, reports_applied is false.
 */
@Injectable()
export class ProgressCurveService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly dash: DashboardService,
  ) {}

  /** GET /dashboard/progress-curve */
  async get(_auth: AuthContext, q: Query): Promise<Json> {
    await this.access.requireRegions('dashboard', 'view');
    await this.access.requireDashboardTab(undefined);
    const regionRaw = oneParam(q, 'region_id');
    const weeksRaw = oneParam(q, 'weeks');
    if (regionRaw !== undefined && !/^[1-7]$/.test(regionRaw)) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'region_id is 1 to 7.' }]);
    if (weeksRaw !== undefined && !/^[0-9]{1,2}$/.test(weeksRaw)) throw problems.validation([{ path: '/weeks', code: 'invalid', message: `weeks is 2 to ${MAX_WEEKS}.` }]);
    const weeks = weeksRaw === undefined ? DEFAULT_WEEKS : Number(weeksRaw);
    if (weeks < 2 || weeks > MAX_WEEKS) throw problems.validation([{ path: '/weeks', code: 'out_of_range', message: `weeks is 2 to ${MAX_WEEKS}.` }]);
    const src = (await this.db.tx.$queryRaw<{ j: { source: string } }[]>`SELECT curve_source_json() AS j`)[0]!.j.source;
    if (src === 'snapshots') return { source: src, reports_applied: false, points: [] };
    const exclude = await this.dash.excludeOverrides({ exclude_overrides: undefined });
    const today = (await this.db.tx.$queryRaw<{ d: string }[]>`SELECT cal_today()::text AS d`)[0]!.d;
    const region = regionRaw ? Number(regionRaw) : null;
    const withReports = src === 'tasks_reports' && (await this.db.tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM register_definitions WHERE register_key = 'site_daily_reports' AND enabled`)[0]!.n > 0;
    const points: { date: string; progress_pct: number; planned_pct: number | null; source: string; report_sites: number }[] = [];
    await this.db.tx.$queryRaw`SELECT set_config('pmis.dash_no_manual', 'on', true)`;
    try {
      for (let k = weeks - 1; k >= 0; k -= 1) {
        const r = await this.dash.withSiteSet(q, () => this.db.tx.$queryRaw<{ ref: string; r: Json }[]>(Prisma.sql`
          SELECT (${today}::date - ${k * 7}::int)::text AS ref,
                 dash_project_status(${today}::date - ${k * 7}::int, ${region}::int, NULL::uuid, 'none'::text, NULL::uuid, ${exclude}::boolean) AS r`));
        const card = ((((r[0]!.r ?? {}) as Json).ps ?? {}) as Json).card as Json | undefined;
        if (!card || card.progress_pct === undefined || card.progress_pct === null) continue;
        let progress = Number(card.progress_pct);
        let fed = 0;
        if (withReports) {
          const siteRows = await this.dash.withSiteSet(q, () => this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`
            SELECT dash_project_status(${r[0]!.ref}::date, ${region}::int, NULL::uuid, 'site'::text, NULL::uuid, ${exclude}::boolean) AS r`));
          const rows = (((((siteRows[0]!.r ?? {}) as Json).ps ?? {}) as Json).rows ?? []) as { key: string; progress_pct: number | null }[];
          const rep = await this.db.tx.$queryRaw<{ code: string; pct: string; rdate: string; last_task: string | null }[]>`
            SELECT s.site_code AS code, x.pct::text AS pct, x.rdate::text AS rdate,
                   (SELECT max(t.approved_date)::text FROM task_instances t WHERE t.site_id = s.id AND t.approved_date <= ${r[0]!.ref}::date) AS last_task
              FROM sites s
              JOIN LATERAL (
                SELECT (rr.data ->> 'actual_progress')::numeric AS pct, (rr.data ->> 'report_date')::date AS rdate
                  FROM register_records rr
                 WHERE rr.register_key = 'site_daily_reports' AND rr.site_id = s.id AND rr.is_current AND rr.state = 'approved'
                   AND (rr.data ->> 'actual_progress') ~ '^[0-9]+(\\.[0-9]+)?$' AND (rr.data ->> 'report_date') ~ '^\\d{4}-\\d{2}-\\d{2}$'
                   AND (rr.data ->> 'report_date')::date <= ${r[0]!.ref}::date
                 ORDER BY (rr.data ->> 'report_date')::date DESC, rr.created_at DESC LIMIT 1) x ON true`;
          let delta = 0;
          for (const row of rows) {
            const hit = rep.find((x) => x.code === row.key);
            if (!hit || row.progress_pct === null || row.progress_pct === undefined) continue;
            if (hit.last_task !== null && hit.rdate <= hit.last_task) continue;
            delta += Math.min(100, Math.max(0, Number(hit.pct))) - Number(row.progress_pct);
            fed += 1;
          }
          if (rows.length > 0 && fed > 0) progress = Math.min(100, Math.max(0, progress + delta / rows.length));
        }
        points.push({ date: r[0]!.ref, progress_pct: Math.round(progress * 1000) / 1000, planned_pct: card.planned_pct === null || card.planned_pct === undefined ? null : Number(card.planned_pct), source: fed > 0 ? 'tasks_reports' : 'tasks', report_sites: fed });
      }
    } finally {
      await this.db.tx.$queryRaw`SELECT set_config('pmis.dash_no_manual', '', true)`;
    }
    return { source: src, reports_applied: withReports, points };
  }
}
