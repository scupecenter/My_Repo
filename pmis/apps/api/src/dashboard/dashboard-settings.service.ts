import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { DbService } from "../db/db.service";
import {
  dashboardSettingsPutSchema,
  healthBandsPutSchema,
  indexTextsPutSchema,
  milestoneWeightSuggestionPutSchema,
  portfolioExceptionsPutSchema,
} from "./dashboard-settings.schema";
import { VersionedSettingService } from "./versioned-setting.service";

interface SettingsJson {
  version: number;
  targets: { sites_per_batch: number | null; monthly_on_air: number | null };
  thresholds: Record<string, { green: number; amber: number }>;
  tabs: Record<string, { order: string[]; hidden: string[]; half?: string[]; sections?: Record<string, string> }>;
  stale_idle_days: number;
  updated_at: string | null;
  updated_by: string | null;
  catalogue: unknown;
}
interface PortfolioExceptionsJson {
  enabled: boolean;
  spi_threshold: number;
  lag_pp_threshold: number;
  site_lag_pp_threshold: number;
  decision_window_days: number;
  max_items: number;
  ordering: "severity" | "next_date" | "lag";
  include_regions: boolean;
  include_unassigned: boolean;
  freshness_warn_days: number;
  perf_p95_budget_ms: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

interface IndexTextsJson {
  lower: number;
  upper: number;
  texts_en: Record<string, string>;
  texts_ar: Record<string, string>;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

interface IndexTextsJson {
  lower: number;
  upper: number;
  texts_en: Record<string, string>;
  texts_ar: Record<string, string>;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

interface HealthBandsJson {
  green: number;
  amber: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * F20 (contract 0.15.24): the global dashboard settings (targets, KPI thresholds, cards per tab). Reads need dashboard.view, so every dashboard reader
 * gets the thresholds. The write goes through admin_save_dashboard_settings (admin.settings edit for all regions, reason, If-Match, audited); the
 * database checks the validation rules again, so a delegate gets exactly what was delegated.
 */
interface MilestoneWeightSuggestionJson {
  enabled: boolean;
  show_difference: boolean;
  warn_over_100: boolean;
  allow_apply: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

@Injectable()
export class DashboardSettingsService extends VersionedSettingService<SettingsJson, typeof dashboardSettingsPutSchema> {
  constructor(db: DbService, access: AccessService) {
    super(db, access, {
      viewModule: "dashboard",
      schema: dashboardSettingsPutSchema,
      read: async (db) => (await db.tx.$queryRaw<{ j: SettingsJson }[]>`SELECT dashboard_settings_json() AS j`)[0]!.j,
      save: async (db, b, version) => {
        const config = {
          targets: b.targets,
          thresholds: b.thresholds,
          tabs: b.tabs,
          // absent = the stored value (the database keeps it)
          ...(b.stale_idle_days !== undefined
            ? { stale_idle_days: b.stale_idle_days }
            : {}),
        };
        return (await db.tx.$queryRaw<{ j: SettingsJson }[]>(Prisma.sql`
          SELECT admin_save_dashboard_settings(${JSON.stringify(config)}::jsonb, ${b.reason}::text, ${version}::int) AS j`))[0]!.j;
      },
      pick: (j) => ({
        targets: j.targets,
        thresholds: j.thresholds,
        tabs: j.tabs,
        stale_idle_days: j.stale_idle_days,
        catalogue: j.catalogue,
      }),
    });
  }

  /** GET /settings/dashboard/health-bands (0.15.435) */
  async getHealthBands(auth: AuthContext) {
    return this.readSetting(auth, "dashboard",
      async (db) => (await db.tx.$queryRaw<{ j: HealthBandsJson }[]>`SELECT health_bands_json() AS j`)[0]!.j,
      (j) => ({ green: j.green, amber: j.amber }));
  }

  /** PUT /settings/dashboard/health-bands (0.15.435) */
  async putHealthBands(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    return this.writeSetting(ifMatch, raw, healthBandsPutSchema,
      async (db, b, version) => (await db.tx.$queryRaw<{ j: HealthBandsJson }[]>(Prisma.sql`
        SELECT admin_save_health_bands(${b.green}::int, ${b.amber}::int, ${b.reason}::text, ${version}::int) AS j`))[0]!.j,
      (j) => ({ green: j.green, amber: j.amber }));
  }

  /** GET /settings/dashboard/portfolio-exceptions (0.15.11614): the exception-first settings, off by default. */
  async getPortfolioExceptions(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const j = (await this.db.tx.$queryRaw<{ j: PortfolioExceptionsJson }[]>`SELECT portfolio_exceptions_json() AS j`)[0]!.j;
    return { ...j, updated_by: await this.resolveUpdatedBy(j) };
  }

  /** PUT /settings/dashboard/portfolio-exceptions (0.15.11614): admin.settings edit, reason, If-Match, audited in the database. */
  async putPortfolioExceptions(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    const j = await this.writeSettingJson(ifMatch, raw, portfolioExceptionsPutSchema,
      async (db, b, version) => {
        const { reason, ...config } = b;
        return (await db.tx.$queryRaw<{ j: PortfolioExceptionsJson }[]>(Prisma.sql`
          SELECT admin_save_portfolio_exceptions(${JSON.stringify(config)}::jsonb, ${reason}::text, ${version}::int) AS j`))[0]!.j;
      });
    return { ...j, updated_by: await this.resolveUpdatedBy(j) };
  }

  /** GET /settings/dashboard/milestone-weight-suggestion (0.15.10570, C5-2): the suggestion switches, advice only. */
  async getMilestoneWeightSuggestion(auth: AuthContext) {
    return this.readSetting(auth, "dashboard",
      async (db) => (await db.tx.$queryRaw<{ j: MilestoneWeightSuggestionJson }[]>`SELECT milestone_weight_suggestion_setting_json() AS j`)[0]!.j,
      (j) => ({ enabled: j.enabled, show_difference: j.show_difference, warn_over_100: j.warn_over_100, allow_apply: j.allow_apply }));
  }

  /** PUT /settings/dashboard/milestone-weight-suggestion (0.15.10570, C5-2): admin.settings edit, reason, If-Match, audited in the database. */
  async putMilestoneWeightSuggestion(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    return this.writeSetting(ifMatch, raw, milestoneWeightSuggestionPutSchema,
      async (db, b, version) => (await db.tx.$queryRaw<{ j: MilestoneWeightSuggestionJson }[]>(Prisma.sql`
        SELECT admin_save_milestone_weight_suggestion(${b.enabled}::boolean, ${b.show_difference}::boolean, ${b.warn_over_100}::boolean, ${b.allow_apply}::boolean, ${b.reason}::text, ${version}::int) AS j`))[0]!.j,
      (j) => ({ enabled: j.enabled, show_difference: j.show_difference, warn_over_100: j.warn_over_100, allow_apply: j.allow_apply }));
  }

  private async textsDto(j: IndexTextsJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<
        { display_name: string; employee_id: string | null }[]
      >`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return {
      version: j.version,
      lower: Number(j.lower),
      upper: Number(j.upper),
      texts_en: j.texts_en,
      texts_ar: j.texts_ar,
      updated_at: j.updated_at,
      updated_by,
    };
  }

  /** GET /settings/dashboard/index-texts (0.15.1051) */
  async getIndexTexts(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const r = await this.db.tx.$queryRaw<{ j: IndexTextsJson }[]>`SELECT dash_index_texts_json() AS j`;
    return this.textsDto(r[0]!.j);
  }

  /** PUT /settings/dashboard/index-texts (0.15.1051) */
  async putIndexTexts(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(indexTextsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: IndexTextsJson }[]>(Prisma.sql`
      SELECT admin_save_dash_index_texts(${b.lower}::numeric, ${b.upper}::numeric, ${JSON.stringify(b.texts_en)}::jsonb, ${JSON.stringify(b.texts_ar)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.textsDto(r[0]!.j);
  }

  private async textsDto(j: IndexTextsJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (j.updated_by) {
      const u = await this.db.tx.$queryRaw<
        { display_name: string; employee_id: string | null }[]
      >`SELECT display_name, employee_id FROM users WHERE id = ${j.updated_by}::uuid`;
      updated_by = { id: j.updated_by, display_name: u[0]?.display_name ?? "", employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    return {
      version: j.version,
      lower: Number(j.lower),
      upper: Number(j.upper),
      texts_en: j.texts_en,
      texts_ar: j.texts_ar,
      updated_at: j.updated_at,
      updated_by,
    };
  }

  /** GET /settings/dashboard/index-texts (0.15.1051) */
  async getIndexTexts(auth: AuthContext) {
    await this.access.requireModuleView(auth, "dashboard");
    const r = await this.db.tx.$queryRaw<{ j: IndexTextsJson }[]>`SELECT dash_index_texts_json() AS j`;
    return this.textsDto(r[0]!.j);
  }

  /** PUT /settings/dashboard/index-texts (0.15.1051) */
  async putIndexTexts(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(indexTextsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: IndexTextsJson }[]>(Prisma.sql`
      SELECT admin_save_dash_index_texts(${b.lower}::numeric, ${b.upper}::numeric, ${JSON.stringify(b.texts_en)}::jsonb, ${JSON.stringify(b.texts_ar)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return this.textsDto(r[0]!.j);
  }
}
