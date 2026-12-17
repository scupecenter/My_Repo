import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';

type Day = { date: string; deliveries: number; approvals: number; issues: number };

/**
 * GET /dashboard/activity-calendar (contract 0.15.803; dashboard item 9). Per day of the last 12 months: deliveries (posted warehouse receipts, by posted day),
 * approvals (tasks approved, by approved date) and issues (issues raised, by raised date). Every count is a count of real records. Plain reads through the app role:
 * the regions of dashboard.view limit the approvals; the issues need issues.view and the deliveries warehouse.view (a series the caller may not see is
 * `visible: false` and not counted); the row-level filter of the database applies underneath.
 */
@Injectable()
export class DashboardActivityService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  async get(): Promise<Record<string, unknown>> {
    const dash = await this.access.requireRegions('dashboard', 'view');
    const inter = (other: number[] | null): number[] | null => (dash === null ? other : other === null ? dash : dash.filter((r) => other.includes(r)));
    const iss = inter(await this.access.regions('issues', 'view'));
    const wh = inter(await this.access.regions('warehouse', 'view'));
    const reg = (col: Prisma.Sql, r: number[] | null) => (r === null ? Prisma.empty : Prisma.sql`AND ${col} = ANY(${r}::int[])`);
    const show = { deliveries: wh === null || wh.length > 0, approvals: dash === null || dash.length > 0, issues: iss === null || iss.length > 0 };
    const today = (await this.db.tx.$queryRaw<{ d: string }[]>(Prisma.sql`SELECT to_char(cal_today(), 'YYYY-MM-DD') AS d`))[0]!.d;
    const from = (await this.db.tx.$queryRaw<{ d: string }[]>(Prisma.sql`SELECT to_char((cal_today() - interval '12 months')::date + 1, 'YYYY-MM-DD') AS d`))[0]!.d;
    const days = new Map<string, Day>();
    const bump = (date: string, k: 'deliveries' | 'approvals' | 'issues', n: number) => {
      const d = days.get(date) ?? { date, deliveries: 0, approvals: 0, issues: 0 };
      d[k] += n;
      days.set(date, d);
    };
    type R = { d: string; n: number };
    if (show.deliveries) {
      const rows = await this.db.tx.$queryRaw<R[]>(Prisma.sql`
        SELECT to_char(m.posted_at::date, 'YYYY-MM-DD') AS d, count(*)::int AS n FROM wh_movements m
        WHERE m.kind = 'receipt' AND m.status = 'posted' AND m.posted_at::date BETWEEN ${from}::date AND ${today}::date ${wh === null ? Prisma.empty : Prisma.sql`AND m.region_id = ANY(${wh}::int[])`}
        GROUP BY 1`);
      for (const r of rows) bump(r.d, 'deliveries', r.n);
    }
    if (show.approvals) {
      const rows = await this.db.tx.$queryRaw<R[]>(Prisma.sql`
        SELECT to_char(t.approved_date, 'YYYY-MM-DD') AS d, count(*)::int AS n FROM task_instances t
        WHERE t.state = 'approved' AND t.approved_date BETWEEN ${from}::date AND ${today}::date ${reg(Prisma.sql`t.region_id`, dash)}
        GROUP BY 1`);
      for (const r of rows) bump(r.d, 'approvals', r.n);
    }
    if (show.issues) {
      const rows = await this.db.tx.$queryRaw<R[]>(Prisma.sql`
        SELECT to_char((CASE WHEN i.data ->> 'raised_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (i.data ->> 'raised_date')::date END), 'YYYY-MM-DD') AS d, count(*)::int AS n FROM (SELECT DISTINCT ON (r.entity_id) r.entity_id, r.region_id, r.data FROM register_records r WHERE r.register_key = 'issues' AND r.state = 'approved' AND r.site_id IS NOT NULL ORDER BY r.entity_id, r.version_no DESC) i
        WHERE (CASE WHEN i.data ->> 'raised_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (i.data ->> 'raised_date')::date END) BETWEEN ${from}::date AND ${today}::date ${reg(Prisma.sql`i.region_id`, iss)}
        GROUP BY 1`);
      for (const r of rows) bump(r.d, 'issues', r.n);
    }
    const list = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
    const sum = (k: 'deliveries' | 'approvals' | 'issues') => list.reduce((s, d) => s + d[k], 0);
    return { from, to: today, visible: show, days: list, totals: { deliveries: sum('deliveries'), approvals: sum('approvals'), issues: sum('issues') } };
  }
}
