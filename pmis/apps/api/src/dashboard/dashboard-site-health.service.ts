import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import { ProblemException, problems } from '../common/problem';
import { DbService } from '../db/db.service';
import { computeSiteHealth, SITE_HEALTH_BANDS_DEFAULT, type SiteHealthCounts } from './dashboard-site-health.rules';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /dashboard/site-health/{site_id} (R2-15, docs/spec/health-chip.md): the health score of one site for the
 * chip beside the site name. Plain reads through the app role, as GET /dashboard/site-map: the caller needs
 * `dashboard.view` (403 `module_forbidden` without it) and `sites.view`, and the site must sit in a region of
 * both (a site outside them, unknown or inactive answers 404, so nothing about it is shown). No SECURITY
 * DEFINER path and no migration: the counts are read from the site's counting tasks, document slots and snags,
 * and the band edges come from the existing `dashboard.health_bands` setting (Settings > Dashboard). The
 * formula and the weights live in dashboard-site-health.rules. Not audited (a read, like GET /dashboard).
 */
@Injectable()
export class DashboardSiteHealthService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  async get(siteId: string) {
    if (!UUID_RE.test(siteId)) throw problems.notFound('There is no such site.');
    const dash = await this.access.requireRegions('dashboard', 'view');
    const sites = await this.access.regions('sites', 'view');
    if (sites !== null && sites.length === 0) {
      throw new ProblemException(403, 'module_forbidden', { detail: 'The site health score needs the view right on the Site Register (sites).' });
    }
    const site = await this.db.tx.$queryRaw<{ id: string; region_id: number }[]>(Prisma.sql`
      SELECT id::text AS id, region_id FROM sites WHERE id = ${siteId}::uuid AND is_active`);
    const row = site[0];
    const inScope = (regions: number[] | null): boolean => regions === null || (row !== undefined && regions.includes(row.region_id));
    if (!row || !inScope(dash) || !inScope(sites)) throw problems.notFound('There is no such site.');
    const counts = await this.db.tx.$queryRaw<SiteHealthCounts[]>(Prisma.sql`
      WITH t AS (
        SELECT ti.state, ti.due_date
        FROM task_instances ti JOIN task_definitions td ON td.id = ti.task_def_id
        WHERE ti.site_id = ${siteId}::uuid AND td.counts_toward_milestone AND NOT ti.is_na AND ti.state NOT IN ('na', 'skipped')
      )
      SELECT
        (SELECT count(*)::int FROM t) AS tasks_total,
        (SELECT count(*)::int FROM t WHERE state = 'approved') AS tasks_approved,
        (SELECT count(*)::int FROM document_slots WHERE site_id = ${siteId}::uuid AND register_entity_id IS NULL AND status <> 'not_required') AS docs_total,
        (SELECT count(*)::int FROM document_slots WHERE site_id = ${siteId}::uuid AND register_entity_id IS NULL AND status = 'approved') AS docs_approved,
        (SELECT count(*)::int FROM snags WHERE site_id = ${siteId}::uuid AND status <> 'cancelled') AS snags_total,
        (SELECT count(*)::int FROM snags WHERE site_id = ${siteId}::uuid AND status = 'closed') AS snags_closed,
        (SELECT count(*)::int FROM t WHERE state NOT IN ('approved', 'locked', 'suspended')) AS open_tasks,
        (SELECT count(*)::int FROM t WHERE state NOT IN ('approved', 'locked', 'suspended') AND due_date < cal_today()) AS late_tasks`);
    const bandsRow = await this.db.tx.$queryRaw<{ j: { green?: unknown; amber?: unknown } }[]>`SELECT health_bands_json() AS j`;
    const green = Number(bandsRow[0]?.j?.green);
    const amber = Number(bandsRow[0]?.j?.amber);
    const bands =
      Number.isInteger(green) && Number.isInteger(amber) && green > amber && amber >= 0 && green <= 100
        ? { green, amber }
        : { ...SITE_HEALTH_BANDS_DEFAULT };
    const { score, band, factors } = computeSiteHealth(counts[0]!, bands);
    return { site_id: row.id, score, band, factors, bands, as_of: new Date().toISOString() };
  }
}
