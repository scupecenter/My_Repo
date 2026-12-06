import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import { DataQualityService } from '../data-quality/data-quality.service';
import { DbService } from '../db/db.service';

/** The windows of the rules (spec D66): permits and contracts "expiring" within 30 days, an issue "aged" after 30 open days. */
export const EXPIRY_DAYS = 30;
export const AGED_DAYS = 30;

export interface ExceptionRow { key: string; area: string; indicator: string; base: number; count: number; pct: number | null; link: string }

/**
 * PX-06 Exceptions & Alerts (DB-05, gap G-D18): Area, Indicator, Base, Count and % of Base, exceptions only (a row with a zero count is not listed). Read only, no table.
 * Each count reads the caller's own regions (sites, issues and permits by region); the contract rows need the contractors view and the data quality row the
 * data quality setting (Settings, Data, Quality: switched off = no row). Every row carries the screen that lists what is behind its count.
 */
@Injectable()
export class DashboardExceptionsService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly dq: DataQualityService) {}

  private async one(sql: Prisma.Sql): Promise<{ base: number; count: number }> {
    const r = await this.db.tx.$queryRaw<{ base: number; count: number }[]>(sql);
    return { base: Number(r[0]?.base ?? 0), count: Number(r[0]?.count ?? 0) };
  }

  async get() {
    const dash = await this.access.requireRegions('dashboard', 'view');
    const reg = (a: string): Prisma.Sql => (dash === null ? Prisma.empty : Prisma.sql` AND ${Prisma.raw(a)}.region_id = ANY(${dash}::int[])`);
    const rows: ExceptionRow[] = [];
    const add = (key: string, area: string, indicator: string, v: { base: number; count: number }, link: string) => {
      if (v.count > 0) rows.push({ key, area, indicator, base: v.base, count: v.count, pct: v.base > 0 ? Math.round((v.count * 1000) / v.base) / 10 : null, link });
    };

    const sites = await this.one(Prisma.sql`SELECT count(*)::int AS base, count(*) FILTER (WHERE s.overall_status::text = 'on_hold')::int AS count FROM sites s WHERE s.is_active ${reg('s')}`);
    add('sites_on_hold', 'sites', 'on_hold', sites, '/sites?overall_status=on_hold');
    const canc = await this.one(Prisma.sql`SELECT count(*)::int AS base, count(*) FILTER (WHERE s.overall_status::text = 'cancelled')::int AS count FROM sites s WHERE s.is_active ${reg('s')}`);
    add('sites_cancelled', 'sites', 'cancelled', canc, '/sites?overall_status=cancelled');

    const open = await this.one(Prisma.sql`SELECT count(*)::int AS base, count(*) FILTER (WHERE i.status::text = 'open')::int AS count FROM issues i JOIN sites s ON s.id = i.site_id AND s.region_id = i.region_id WHERE s.is_active ${reg('i')}`);
    add('issues_open', 'issues', 'open', open, '/registers/issues');
    const aged = await this.one(Prisma.sql`SELECT count(*) FILTER (WHERE i.status::text = 'open')::int AS base, count(*) FILTER (WHERE i.status::text = 'open' AND i.raised_date < CURRENT_DATE - ${AGED_DAYS}::int)::int AS count FROM issues i JOIN sites s ON s.id = i.site_id AND s.region_id = i.region_id WHERE s.is_active ${reg('i')}`);
    add('issues_aged', 'issues', 'aged', aged, '/registers/issues');

    const perm = await this.one(Prisma.sql`SELECT count(*)::int AS base,
        count(*) FILTER (WHERE p.valid_to >= CURRENT_DATE AND p.valid_to <= CURRENT_DATE + ${EXPIRY_DAYS}::int)::int AS count
      FROM permit_records p JOIN sites s ON s.id = p.site_id AND s.region_id = p.region_id
      WHERE s.is_active AND s.overall_status::text <> 'cancelled' AND p.status = 'Approved' AND p.has_expiry ${reg('p')}`);
    add('permits_expiring', 'permits', 'expiring', perm, '/registers/permits');
    const permExp = await this.one(Prisma.sql`SELECT count(*)::int AS base, count(*) FILTER (WHERE p.valid_to < CURRENT_DATE)::int AS count
      FROM permit_records p JOIN sites s ON s.id = p.site_id AND s.region_id = p.region_id
      WHERE s.is_active AND s.overall_status::text <> 'cancelled' AND p.status = 'Approved' AND p.has_expiry ${reg('p')}`);
    add('permits_expired', 'permits', 'expired', permExp, '/registers/permits');

    const contractors = await this.access.regions('contractors', 'view');
    if (contractors === null || contractors.length > 0) {
      const con = await this.one(Prisma.sql`SELECT count(*)::int AS base, count(*) FILTER (WHERE c.end_date >= CURRENT_DATE AND c.end_date <= CURRENT_DATE + ${EXPIRY_DAYS}::int)::int AS count
        FROM external_party_contracts c WHERE c.status = 'active' AND c.end_date IS NOT NULL`);
      add('contracts_expiring', 'contracts', 'expiring', con, '/registers/contractors');
    }

    const q = await this.dq.report({});
    if (q.enabled) {
      const n = q.checks.reduce((a, c) => a + c.count, 0);
      add('data_quality', 'data', 'quality_gaps', { base: sites.base, count: n }, '/admin/settings/data/quality');
    }
    return { rules: { expiry_days: EXPIRY_DAYS, aged_days: AGED_DAYS }, items: rows };
  }
}
