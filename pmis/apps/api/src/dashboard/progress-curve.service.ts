import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { oneParam, Query } from '../common/query';
import { DbService } from '../db/db.service';
import { DashboardService } from './dashboard.service';

type Json = Record<string, unknown>;
/** The former constants; the settings dashboard.curve_default_weeks and dashboard.curve_max_weeks (System values, 2793) replace them when saved. */
const DEFAULT_WEEKS = 12;
const MAX_WEEKS = 26;

/**
 * Contract 0.15.1190: the points of the progress curve (planned vs actual, the base of the weekly velocity and the forecast) computed when asked, from task
 * data, for the weeks ending today. The Project Status engine runs once per week with that week's reference date and with pmis.dash_no_manual on, so a
 * central item typed by hand (manual value or manual plan points) is left out and the weights of the rest are renormalised. Nothing is stored.
 * The source is the setting dashboard.curve_source: with `snapshots` the card keeps reading the frozen snapshots and this answers no points.
 * `tasks_reports` is task data plus the Site Daily Reports; until that register is in this database the answer says `reports_applied: false`.
 */
@Injectable()
export class ProgressCurveService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly dash: DashboardService,
  ) {}

  /** A whole number from the settings table (System values, 2793); the old constant when missing, not a number or out of range. */
  private async settingInt(key: string, def: number, lo: number, hi: number): Promise<number> {
    const r = await this.db.tx.$queryRaw<{ v: string | null }[]>(Prisma.sql`SELECT calc_setting(${key}::text, to_jsonb(${def}::int)) #>> '{}' AS v`);
    const n = Number(r[0]?.v);
    return Number.isInteger(n) && n >= lo && n <= hi ? n : def;
  }

  /** GET /dashboard/progress-curve */
  async get(_auth: AuthContext, q: Query): Promise<Json> {
    await this.access.requireRegions('dashboard', 'view');
    await this.access.requireDashboardTab(undefined);
    const maxWeeks = await this.settingInt('dashboard.curve_max_weeks', MAX_WEEKS, 2, 52);
    const defWeeks = Math.min(await this.settingInt('dashboard.curve_default_weeks', DEFAULT_WEEKS, 2, 52), maxWeeks);
    const regionRaw = oneParam(q, 'region_id');
    const weeksRaw = oneParam(q, 'weeks');
    if (regionRaw !== undefined && !/^[1-7]$/.test(regionRaw)) throw problems.validation([{ path: '/region_id', code: 'invalid', message: 'region_id is 1 to 7.' }]);
    if (weeksRaw !== undefined && !/^[0-9]{1,2}$/.test(weeksRaw)) throw problems.validation([{ path: '/weeks', code: 'invalid', message: `weeks is 2 to ${maxWeeks}.` }]);
    const weeks = weeksRaw === undefined ? defWeeks : Number(weeksRaw);
    if (weeks < 2 || weeks > maxWeeks) throw problems.validation([{ path: '/weeks', code: 'out_of_range', message: `weeks is 2 to ${maxWeeks}.` }]);
    const src = (await this.db.tx.$queryRaw<{ j: { source: string } }[]>`SELECT curve_source_json() AS j`)[0]!.j.source;
    if (src === 'snapshots') return { source: src, reports_applied: false, points: [] };
    const exclude = await this.dash.excludeOverrides({ exclude_overrides: undefined });
    const today = (await this.db.tx.$queryRaw<{ d: string }[]>`SELECT cal_today()::text AS d`)[0]!.d;
    const region = regionRaw ? Number(regionRaw) : null;
    const points: { date: string; progress_pct: number; planned_pct: number | null }[] = [];
    await this.db.tx.$queryRaw`SELECT set_config('pmis.dash_no_manual', 'on', true)`;
    try {
      for (let k = weeks - 1; k >= 0; k -= 1) {
        const r = await this.dash.withSiteSet(q, () => this.db.tx.$queryRaw<{ ref: string; r: Json }[]>(Prisma.sql`
          SELECT (${today}::date - ${k * 7}::int)::text AS ref,
                 dash_project_status(${today}::date - ${k * 7}::int, ${region}::int, NULL::uuid, 'none'::text, NULL::uuid, ${exclude}::boolean) AS r`));
        const card = ((((r[0]!.r ?? {}) as Json).ps ?? {}) as Json).card as Json | undefined;
        if (!card || card.progress_pct === undefined || card.progress_pct === null) continue;
        points.push({ date: r[0]!.ref, progress_pct: Number(card.progress_pct), planned_pct: card.planned_pct === null || card.planned_pct === undefined ? null : Number(card.planned_pct) });
      }
    } finally {
      await this.db.tx.$queryRaw`SELECT set_config('pmis.dash_no_manual', '', true)`;
    }
    return { source: src, reports_applied: false, points };
  }
}
