import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import {
  effectivePmoRiskSettings,
  PMO_RISK_SETTINGS_DEFAULTS,
} from "./pmo-risk.rules";

// PMO-05 (0.15.9905): thin service over the 9794 SQL functions. The SQL
// does the reading, the visibility check and the writing; this layer only
// passes the caller's regions and shapes the answers.
//
// Reads need the caller's risks VIEW regions; response writes need risks
// EDIT regions; settings need admin.settings. A caller with no regions at
// all gets { available: false } instead of an error, so the page can say
// the view is unavailable rather than failing.

@Injectable()
export class PmoRiskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  private async viewRegions(auth: AuthContext): Promise<number[] | null> {
    return this.access.regions(auth, "risks", "view");
  }

  private async editRegions(auth: AuthContext): Promise<number[] | null> {
    return this.access.requireRegions(auth, "risks", "edit");
  }

  private async unavailable() {
    return { available: false };
  }

  async aggregation(
    auth: AuthContext,
    portfolioId: string | null,
    siteId: string | null,
    top: number,
  ) {
    const regions = await this.viewRegions(auth);
    if (regions && regions.length === 0) return this.unavailable();
    const [row] = await this.prisma.$queryRawUnsafe<{ result: unknown }[]>(
      `SELECT public.pmo_risk_aggregation($1, $2, $3, $4) AS result`,
      portfolioId,
      siteId,
      regions,
      top,
    );
    return row.result;
  }

  async exposureTrend(
    auth: AuthContext,
    portfolioId: string | null,
    siteId: string | null,
    weeks: number,
  ) {
    const regions = await this.viewRegions(auth);
    if (regions && regions.length === 0) return this.unavailable();
    const [row] = await this.prisma.$queryRawUnsafe<{ result: unknown }[]>(
      `SELECT public.pmo_risk_exposure_trend($1, $2, $3, $4) AS result`,
      portfolioId,
      siteId,
      regions,
      weeks,
    );
    return row.result;
  }

  async responses(auth: AuthContext, riskId: string) {
    const regions = await this.viewRegions(auth);
    if (regions && regions.length === 0) return { risk_id: riskId, items: [] };
    const [row] = await this.prisma.$queryRawUnsafe<{ result: unknown }[]>(
      `SELECT public.pmo_risk_responses_json($1, $2) AS result`,
      riskId,
      regions,
    );
    return row.result;
  }

  async createResponse(
    auth: AuthContext,
    riskId: string,
    body: {
      strategy: string;
      status?: string | null;
      owner?: string | null;
      due_date?: string | null;
      notes?: string | null;
      portfolio_id?: string | null;
      site_id?: string | null;
    },
  ) {
    const regions = await this.editRegions(auth);
    const [row] = await this.prisma.$queryRawUnsafe<{ result: string }[]>(
      `SELECT public.pmo_risk_response_create($1, $2, $3, $4, $5, $6, $7, $8, $9) AS result`,
      riskId,
      body.strategy,
      body.status ?? null,
      body.owner ?? null,
      body.due_date ?? null,
      body.notes ?? null,
      body.portfolio_id ?? null,
      body.site_id ?? null,
      regions,
    );
    return { id: row.result };
  }

  async updateResponse(
    auth: AuthContext,
    responseId: string,
    body: {
      strategy?: string | null;
      status?: string | null;
      owner?: string | null;
      due_date?: string | null;
      notes?: string | null;
      row_version?: number | null;
    },
  ) {
    const regions = await this.editRegions(auth);
    const [row] = await this.prisma.$queryRawUnsafe<{ result: unknown }[]>(
      `SELECT public.pmo_risk_response_update($1, $2, $3, $4, $5, $6, $7, $8) AS result`,
      responseId,
      body.strategy ?? null,
      body.status ?? null,
      body.owner ?? null,
      body.due_date ?? null,
      body.notes ?? null,
      body.row_version ?? null,
      regions,
    );
    return row.result;
  }

  async captureSnapshot(
    auth: AuthContext,
    body: { scope: string; site_id?: string | null; portfolio_id?: string | null },
  ) {
    const regions = await this.editRegions(auth);
    const [row] = await this.prisma.$queryRawUnsafe<{ result: unknown }[]>(
      `SELECT public.pmo_risk_exposure_capture($1, $2, $3, $4) AS result`,
      body.scope,
      body.site_id ?? null,
      body.portfolio_id ?? null,
      regions,
    );
    return row.result;
  }

  async settings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "admin.settings");
    const [row] = await this.prisma.$queryRawUnsafe<{ result: unknown }[]>(
      `SELECT public.pmo_risk_settings() AS result`,
    );
    return effectivePmoRiskSettings(row.result);
  }

  async saveSettings(
    auth: AuthContext,
    body: { settings: Record<string, unknown>; reason: string },
  ) {
    await this.access.requireAdmin(auth, "admin.settings", "edit");
    const current = await this.settings(auth);
    const merged = {
      trend_weeks:
        typeof body.settings.trend_weeks === "number"
          ? body.settings.trend_weeks
          : current.trend_weeks,
      snapshot_weekday:
        typeof body.settings.snapshot_weekday === "number"
          ? body.settings.snapshot_weekday
          : current.snapshot_weekday,
      top_risks:
        typeof body.settings.top_risks === "number"
          ? body.settings.top_risks
          : current.top_risks,
      include_closed:
        typeof body.settings.include_closed === "boolean"
          ? body.settings.include_closed
          : current.include_closed,
    };
    const [row] = await this.prisma.$queryRawUnsafe<{ result: unknown }[]>(
      `SELECT public.admin_save_pmo_risk_settings($1::jsonb, $2) AS result`,
      JSON.stringify(merged),
      body.reason,
    );
    return effectivePmoRiskSettings(row.result);
  }
}
