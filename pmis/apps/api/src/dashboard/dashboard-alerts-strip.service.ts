import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { DbService } from '../db/db.service';
import { limit } from '../common/ops-limits';

interface StripExpiry { register_key: string; name_en: string; name_ar: string | null; field: string; expired: number; soon: number; lead_days: number }
export interface AlertsStrip {
  expiries: StripExpiry[];
  failed_jobs: { count: number; names: string[] } | null;
  link_health: { links: number; orphan_rows: number } | null;
  /** Contractor team safety certificates (external_teams.safety_cert_expiry); null when the caller cannot view the Contractors register. */
  team_certs: { expired: number; soon: number; lead_days: number } | null;
}

/**
 * FINAL-D3, one alerts strip over what the system already watches. Derived and read only, no table and no new setting:
 * (a) expiries: for each register of the setting `expiry.radar` (Settings > Expiry radar: permits, leases, certificates, warranty, calibration, training
 * as an admin adds them), the approved current records whose date has passed (expired) or falls within the longest lead time (soon), by the regions
 * the caller may view in that register; (b) failed jobs of the last 24 hours (System Admin only, else null); (c) link health: the declared register
 * links with dangling rows (System Admin only, else null).
 */
@Injectable()
export class DashboardAlertsStripService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async strip(): Promise<AlertsStrip> {
    const cfgRow = (await this.db.tx.$queryRaw<{ v: unknown }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = 'expiry.radar'`))[0]?.v as
      { enabled?: boolean; registers?: Record<string, { field?: unknown; lead_days?: unknown }> } | undefined;
    const expiries: StripExpiry[] = [];
    if (cfgRow && cfgRow.enabled !== false && cfgRow.registers && typeof cfgRow.registers === 'object') {
      for (const [key, v] of Object.entries(cfgRow.registers)) {
        const field = typeof v?.field === 'string' && /^[a-z][a-z0-9_]{0,40}$/.test(v.field) ? v.field : null;
        const leads = Array.isArray(v?.lead_days) ? v.lead_days.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 999) : [];
        if (!field || leads.length === 0) continue;
        const regs = await this.access.regions(key, 'view');
        if (regs !== null && regs.length === 0) continue;
        const vis = regs === null ? Prisma.sql`true` : Prisma.sql`r.region_id = ANY(${regs}::int[])`;
        const lead = Math.max(...leads);
        if (key === 'warehouse') {
          // 1375: the warehouse entry reads the item master (warehouse_items.expiry_date, central stock), not register records
          const w = (await this.db.tx.$queryRaw<{ expired: number; soon: number; name_en: string | null; name_ar: string | null }[]>(Prisma.sql`
            SELECT x.expired, x.soon, (SELECT d.name_en FROM public.register_definitions d WHERE d.register_key = ${key}) AS name_en,
                   (SELECT d.name_ar FROM public.register_definitions d WHERE d.register_key = ${key}) AS name_ar
            FROM public.dash_strip_warehouse_expiry(${lead}::int) x`))[0];
          if (w && (w.expired > 0 || w.soon > 0)) expiries.push({ register_key: key, name_en: w.name_en ?? key, name_ar: w.name_ar, field, expired: w.expired, soon: w.soon, lead_days: lead });
          continue;
        }
        const row = (await this.db.tx.$queryRaw<{ expired: number; soon: number; name_en: string | null; name_ar: string | null }[]>(Prisma.sql`
          SELECT count(*) FILTER (WHERE (r.data ->> ${field})::date < public.cal_today())::int AS expired,
                 count(*) FILTER (WHERE (r.data ->> ${field})::date BETWEEN public.cal_today() AND public.cal_today() + ${lead}::int)::int AS soon,
                 (SELECT d.name_en FROM public.register_definitions d WHERE d.register_key = ${key}) AS name_en,
                 (SELECT d.name_ar FROM public.register_definitions d WHERE d.register_key = ${key}) AS name_ar
          FROM public.register_records r
          WHERE r.register_key = ${key} AND r.is_current AND r.state = 'approved' AND ${vis} AND (r.data ->> ${field}) ~ '^\\d{4}-\\d{2}-\\d{2}$'`))[0];
        if (row && (row.expired > 0 || row.soon > 0)) expiries.push({ register_key: key, name_en: row.name_en ?? key, name_ar: row.name_ar, field, expired: row.expired, soon: row.soon, lead_days: lead });
      }
      expiries.sort((a, b) => b.expired - a.expired || b.soon - a.soon || a.register_key.localeCompare(b.register_key));
    }
    const admin = await this.access.isSystemAdmin();
    let failed: AlertsStrip['failed_jobs'] = null;
    let links: AlertsStrip['link_health'] = null;
    if (admin) {
      const jobs = await this.db.tx.$queryRaw<{ name: string }[]>(Prisma.sql`
        SELECT name FROM log_job_runs_read(jsonb_build_object('outcome', 'failed', 'from', (now() - make_interval(hours => ${limit('jobs.alert_lookback_hours')}::int))::text), 200)`);
      failed = { count: jobs.length, names: [...new Set(jobs.map((j) => j.name))].slice(0, 5) };
      const o = (await this.db.tx.$queryRaw<{ j: { orphan_rows?: number }[] }[]>(Prisma.sql`SELECT register_link_orphans_json(100) AS j`))[0]?.j ?? [];
      const bad = o.filter((x) => Number(x.orphan_rows) > 0);
      links = { links: bad.length, orphan_rows: bad.reduce((s, x) => s + Number(x.orphan_rows), 0) };
    }
    const tc = (await this.db.tx.$queryRaw<{ expired: number; soon: number; lead_days: number; visible: boolean }[]>(Prisma.sql`SELECT * FROM public.dash_strip_team_certs()`))[0];
    const team_certs = tc?.visible && (tc.expired > 0 || tc.soon > 0) ? { expired: tc.expired, soon: tc.soon, lead_days: tc.lead_days } : null;
    return { expiries, failed_jobs: failed, link_health: links, team_certs };
  }
}
