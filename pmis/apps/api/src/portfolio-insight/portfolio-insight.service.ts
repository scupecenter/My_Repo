import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { parseIfMatch } from "../common/etag";
import { ProblemException } from "../common/problem";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import {
  PORTFOLIO_INSIGHT_KINDS,
  portfolioInsightSaveSchemaFor,
  portfolioInsightSettingsPutSchema,
  type PortfolioInsightKind,
} from "./portfolio-insight.schema";

interface InsightSettingsState {
  settings: {
    enabled: boolean;
    benchmark_min_sample: number;
    capability_target_maturity: number;
    coverage_default_radius_km: number;
    engagement_overdue_days: number;
    contractor360_min_sample: number;
    notify_admins: boolean;
  };
  version: number;
  updated_at: string | null;
}

/**
 * Portfolio insight pack (0.15.10947, migration 10947): stakeholder engagement, internal benchmarking,
 * telecom capability map, contractor 360, coverage layer and lessons for new projects. The setting
 * `portfolio.insight` is off by default and that default is preserved exactly: while off, every data
 * door answers `not_found` in the database (portfolio_insight_gate). The insight records carry no
 * region of their own and the aggregations (contractor 360, coverage coordinates) span every region,
 * so data reads need dashboard.view in ALL regions plus the pmo dashboard tab — a region-scoped
 * caller is refused here and again in portfolio_insight_gate, never shown another region's rows.
 * Writes need admin.settings edit plus a reason and are audited in the database doors.
 */
@Injectable()
export class PortfolioInsightService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  /** GET /settings/dashboard/portfolio-insight */
  async getSettings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const r = await this.db.tx.$queryRaw<{ j: InsightSettingsState }[]>`SELECT portfolio_insight_settings_state() AS j`;
    return r[0]!.j;
  }

  /** PUT /settings/dashboard/portfolio-insight: admin.settings edit, reason, If-Match, audited. */
  async putSettings(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const { reason, ...settings } = parse(portfolioInsightSettingsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: InsightSettingsState }[]>(Prisma.sql`
      SELECT admin_set_portfolio_insight_settings(${JSON.stringify(settings)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }

  private async read(_auth: AuthContext, sql: Prisma.Sql) {
    // All-regions dashboard.view (null = every region) and the pmo tab: the insight
    // aggregations are portfolio-wide, so a region-scoped grant must not widen into them.
    const regions = await this.access.requireRegions("dashboard", "view");
    if (regions !== null) {
      throw new ProblemException(403, "action_forbidden", {
        detail: "Portfolio insight covers every region; it needs dashboard.view in all regions.",
      });
    }
    await this.access.requireDashboardTab();
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
    return r[0]!.j;
  }

  /** GET /portfolio/insight: every stored insight record in one document. */
  overview(auth: AuthContext) {
    return this.read(auth, Prisma.sql`SELECT portfolio_insight_json() AS j`);
  }

  /** GET /portfolio/insight/stakeholder-engagement */
  stakeholderEngagement(auth: AuthContext) {
    return this.read(auth, Prisma.sql`SELECT stakeholder_engagement_json() AS j`);
  }

  /** GET /portfolio/insight/benchmark?metric=&period= */
  async benchmark(auth: AuthContext, metric: string | undefined, period: string | undefined) {
    if (!metric?.trim() || !period?.trim()) {
      throw new ProblemException(422, "validation_failed", {
        detail: "The metric and period query parameters are required.",
        errors: [
          ...(metric?.trim() ? [] : [{ path: "/metric", code: "required", message: "metric is required" }]),
          ...(period?.trim() ? [] : [{ path: "/period", code: "required", message: "period is required" }]),
        ],
      });
    }
    return this.read(auth, Prisma.sql`SELECT benchmark_json(${metric}::text, ${period}::text) AS j`);
  }

  /** GET /portfolio/insight/capability-map */
  capabilityMap(auth: AuthContext) {
    return this.read(auth, Prisma.sql`SELECT capability_map_json() AS j`);
  }

  /** GET /portfolio/insight/contractor-360 */
  contractor360(auth: AuthContext) {
    return this.read(auth, Prisma.sql`SELECT contractor_360_json() AS j`);
  }

  /** GET /portfolio/insight/coverage-layer */
  coverageLayer(auth: AuthContext) {
    return this.read(auth, Prisma.sql`SELECT coverage_layer_json() AS j`);
  }

  /** GET /portfolio/insight/lessons?project=&category= */
  async lessons(auth: AuthContext, project: string | undefined, category: string | undefined) {
    if (!project?.trim()) {
      throw new ProblemException(422, "validation_failed", {
        detail: "The project query parameter is required.",
        errors: [{ path: "/project", code: "required", message: "project is required" }],
      });
    }
    return this.read(
      auth,
      Prisma.sql`SELECT lessons_for_new_project_json(${project}::text, ${category?.trim() ? category : null}::text) AS j`,
    );
  }

  /** POST /portfolio/insight/:kind: admin.settings edit, reason, audited and notified in the database. */
  async save(_auth: AuthContext, kind: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    if (!(PORTFOLIO_INSIGHT_KINDS as readonly string[]).includes(kind)) {
      throw new ProblemException(404, "not_found", { detail: "Unknown portfolio insight kind." });
    }
    const { reason, ...record } = parse(portfolioInsightSaveSchemaFor(kind as PortfolioInsightKind), raw);
    const r = await this.db.tx.$queryRaw<{ j: { id: string; version: number } }[]>(Prisma.sql`
      SELECT portfolio_insight_save(${kind as PortfolioInsightKind}::text, ${JSON.stringify(record)}::jsonb, ${reason}::text) AS j`);
    return r[0]!.j;
  }
}
