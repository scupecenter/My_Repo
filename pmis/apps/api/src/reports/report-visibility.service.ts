import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

type Json = Record<string, unknown>;

const reason = z.string().trim().min(3).max(500);
const DOMAINS = ['portfolio', 'project_health', 'earned_value', 'risk', 'benefits', 'gates', 'resources'] as const;
const depthBody = z
  .object({
    domains: z.array(z.enum(DOMAINS)),
    max_drill_depth: z.number().int().min(1).max(5),
    show_variances: z.boolean(),
    show_audit: z.boolean(),
    allow_record_drill: z.boolean(),
    reason,
  })
  .strict();
const memberBody = z
  .object({
    portfolio_key: z.string().trim().min(1).max(120),
    project_key: z.string().trim().min(1).max(120),
    user_id: z.string().uuid(),
    role_level: z.enum(['executive', 'pmo', 'delivery']),
    reason,
  })
  .strict();
const registerBody = z
  .object({
    report_view_id: z.string().uuid(),
    metric_key: z.string().trim().min(1).max(120),
    reason,
  })
  .strict();

/**
 * Role visibility + PMO-type depth + single-engine reconciliation (R1-8, P1-13/P1-17/P1-14; migration 10140,
 * stacked on #3874 PMO-09). The Report Center is the PMO intelligence center, and three things hold at once:
 *
 * - P1-13: every PMO role level sees only its depth. Executive sees portfolio rollups, never record drill;
 *   PMO sees the whole portfolio; delivery sees only its own projects, filtered by portfolio membership.
 * - P1-17: the depth follows the live PMO type (#3865, setting `pmo.type`): Controlling shows the deeper
 *   controls (variances, audit), Supportive lighter. The type is read live, never copied; no type ever hides
 *   a feature or a setting — it changes depth only.
 * - P1-14: one engine. #3874 defines the PMO reports and metrics; the Center consumes and delivers on the
 *   same engine and the same metrics dictionary. The reconciliation registry maps every Center report to
 *   exactly one dictionary metric, and the reconcile door flags any drift. The Center never computes a metric
 *   of its own: values come from pmo_metric_value, the dictionary's own door.
 */
@Injectable()
export class ReportVisibilityService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async door(sql: Prisma.Sql): Promise<Json> {
    await this.db.tx.$executeRaw`SAVEPOINT report_visibility`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Json | null }[]>(sql);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT report_visibility`;
      return rows[0]?.r ?? {};
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT report_visibility`;
      throw p;
    }
  }

  /** The caller's visibility: memberships with per-portfolio depth, the live type profile, the role depths. */
  async visibility(): Promise<Json> {
    await this.access.requireRegions('reports', 'view');
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT report_visibility_for() AS r`);
    const regions = await this.access.regions('reports', 'view');
    return { ...(rows[0]?.r ?? {}), viewer_regions: regions };
  }

  /** The depth profile of the live PMO type. */
  async depth(): Promise<Json> {
    await this.access.requireRegions('reports', 'view');
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT report_depth_for_type() AS r`);
    return rows[0]?.r ?? {};
  }

  /** The reconciliation registry: every Center report and its one dictionary metric, with its status. */
  async registry(): Promise<Json> {
    await this.access.requireRegions('reports', 'view');
    const rows = await this.db.tx.$queryRaw<{ r: Json[] }[]>(Prisma.sql`SELECT report_engine_registry_json() AS r`);
    return { items: rows[0]?.r ?? [] };
  }

  /** Runs the single-engine reconciliation (registry against the PMO-09 dictionary). */
  async reconcile(): Promise<Json> {
    await this.access.requireRegions('reports', 'view');
    return this.door(Prisma.sql`SELECT report_engine_reconcile() AS r`);
  }

  /** Registers one Center report against exactly one dictionary metric. */
  async register(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(registerBody, raw);
    await this.access.requireAdmin('admin.settings', 'edit');
    return this.door(
      Prisma.sql`SELECT report_engine_register(${b.report_view_id}::uuid, ${b.metric_key}::text, ${b.reason}::text) AS r`,
    );
  }

  /** Sets the depth of one role level. */
  async setDepth(auth: AuthContext, level: string, raw: unknown): Promise<Json> {
    if (!['executive', 'pmo', 'delivery'].includes(level)) throw problems.notFound();
    const { reason, ...body } = parse(depthBody, raw);
    await this.access.requireAdmin('admin.settings', 'edit');
    return this.door(
      Prisma.sql`SELECT admin_set_report_role_depth(${level}::text, ${JSON.stringify(body)}::jsonb, ${reason}::text) AS r`,
    );
  }

  /** Seeds or replaces one portfolio membership (the portfolio board #3870 writes these when it lands). */
  async setMember(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(memberBody, raw);
    await this.access.requireAdmin('admin.settings', 'edit');
    return this.door(
      Prisma.sql`SELECT report_portfolio_member_set(${b.portfolio_key}::text, ${b.project_key}::text, ${b.user_id}::uuid, ${b.role_level}::text, ${b.reason}::text) AS r`,
    );
  }

  /**
   * One metric's value through the single engine (pmo_metric_value): the Center never computes a metric of
   * its own. The caller's own regions apply, and the value is the dictionary's value.
   */
  async metricValue(key: string, regionId?: number, asOf?: string): Promise<Json> {
    await this.access.requireRegions('reports', 'view');
    if (!/^[a-z0-9_]{1,120}$/.test(key)) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(
      Prisma.sql`SELECT pmo_metric_value(${key}::text, ${regionId ?? null}::int, ${asOf ?? null}::date) AS r`,
    );
    return rows[0]?.r ?? {};
  }
}
