import { Injectable } from "@nestjs/common";
import { DbService } from "../db/db.service";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { effectivePmoRiskSettings } from "./pmo-risk.rules";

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
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async viewRegions(): Promise<number[] | null> {
    return this.access.regions("risks", "view");
  }

  private async editRegions(): Promise<number[] | null> {
    return this.access.requireRegions("risks", "edit");
  }

  private async unavailable() {
    return { available: false };
  }

  async aggregation(
    _auth: AuthContext,
    portfolioId: string | null,
    siteId: string | null,
    top: number | null,
  ) {
    const regions = await this.viewRegions();
    if (regions && regions.length === 0) return this.unavailable();
    const [row] = await this.db.tx.$queryRaw<{ result: unknown }[]>`
      SELECT public.pmo_risk_aggregation(${portfolioId}, ${siteId}, ${regions}, ${top}) AS result
    `;
    return row!.result;
  }

  async exposureTrend(
    _auth: AuthContext,
    portfolioId: string | null,
    siteId: string | null,
    weeks: number | null,
  ) {
    const regions = await this.viewRegions();
    if (regions && regions.length === 0) return this.unavailable();
    const [row] = await this.db.tx.$queryRaw<{ result: unknown }[]>`
      SELECT public.pmo_risk_exposure_trend(${portfolioId}, ${siteId}, ${regions}, ${weeks}) AS result
    `;
    return row!.result;
  }

  async responses(_auth: AuthContext, riskId: string) {
    const regions = await this.viewRegions();
    if (regions && regions.length === 0) return { risk_id: riskId, items: [] };
    const [row] = await this.db.tx.$queryRaw<{ result: unknown }[]>`
      SELECT public.pmo_risk_responses_json(${riskId}, ${regions}) AS result
    `;
    return row!.result;
  }

  async createResponse(
    _auth: AuthContext,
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
    const regions = await this.editRegions();
    const [row] = await this.db.tx.$queryRaw<{ result: string }[]>`
      SELECT public.pmo_risk_response_create(${riskId}, ${body.strategy}, ${body.status ?? null},
        ${body.owner ?? null}, ${body.due_date ?? null}, ${body.notes ?? null},
        ${body.portfolio_id ?? null}, ${body.site_id ?? null}, ${regions}) AS result
    `;
    return { id: row!.result };
  }

  async updateResponse(
    _auth: AuthContext,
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
    const regions = await this.editRegions();
    const [row] = await this.db.tx.$queryRaw<{ result: unknown }[]>`
      SELECT public.pmo_risk_response_update(${responseId}, ${body.strategy ?? null}, ${body.status ?? null},
        ${body.owner ?? null}, ${body.due_date ?? null}, ${body.notes ?? null},
        ${body.row_version ?? null}, ${regions}) AS result
    `;
    return row!.result;
  }

  async captureSnapshot(
    _auth: AuthContext,
    body: { scope: string; site_id?: string | null; portfolio_id?: string | null },
  ) {
    const regions = await this.editRegions();
    const [row] = await this.db.tx.$queryRaw<{ result: unknown }[]>`
      SELECT public.pmo_risk_exposure_capture(${body.scope}, ${body.site_id ?? null}, ${body.portfolio_id ?? null}, ${regions}) AS result
    `;
    return row!.result;
  }

  async settings(auth: AuthContext) {
    await this.access.requireModuleView(auth, "admin.settings");
    const [row] = await this.db.tx.$queryRaw<{ result: unknown }[]>`
      SELECT public.pmo_risk_settings() AS result
    `;
    return effectivePmoRiskSettings(row!.result);
  }

  async saveSettings(
    auth: AuthContext,
    body: { settings: Record<string, unknown>; reason: string },
  ) {
    await this.access.requireAdmin("admin.settings", "edit");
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
    const [row] = await this.db.tx.$queryRaw<{ result: unknown }[]>`
      SELECT public.admin_save_pmo_risk_settings(${JSON.stringify(merged)}::jsonb, ${body.reason}) AS result
    `;
    return effectivePmoRiskSettings(row!.result);
  }

  // --- Risk appetite and reserve (9924) ---
  async appetiteSettings() {
    const [row] = await this.db.tx.$queryRaw<{ result: unknown }[]>`
      SELECT public.pmo_risk_appetite_settings_state() AS result`;
    return row!.result;
  }
  async saveAppetiteSettings(auth: AuthContext, body: { settings: Record<string, unknown>; reason: string; version?: number }) {
    await this.access.requireAdmin("admin.settings", "edit");
    void auth;
    const [row] = await this.db.tx.$queryRaw<{ result: unknown }[]>`
      SELECT public.admin_set_pmo_risk_appetite_settings(${JSON.stringify(body.settings)}::jsonb, ${body.reason}, ${body.version ?? null}) AS result`;
    return row!.result;
  }
  async appetite() {
    const [row] = await this.db.tx.$queryRaw<{ result: unknown }[]>`
      SELECT public.pmo_risk_appetite_json() AS result`;
    return row!.result;
  }
  async saveAppetite(auth: AuthContext, kind: string, body: { record: Record<string, unknown>; reason: string }) {
    await this.access.requireAdmin("admin.settings", "edit");
    void auth;
    const [row] = await this.db.tx.$queryRaw<{ result: unknown }[]>`
      SELECT public.pmo_risk_appetite_save(${kind}, ${JSON.stringify(body.record)}::jsonb, ${body.reason}) AS result`;
    return row!.result;
  }
  async appetiteCheck(q: Record<string, unknown>) {
    const [row] = await this.db.tx.$queryRaw<{ result: unknown }[]>`
      SELECT public.pmo_risk_appetite_check(${String(q.scope_kind ?? 'project')}, ${String(q.scope_ref ?? '')},
        ${q.exposure_amount === undefined ? null : Number(q.exposure_amount)},
        ${q.critical_risks === undefined ? null : Number(q.critical_risks)},
        ${JSON.stringify(typeof q.risks === 'string' ? JSON.parse(q.risks) : [])}::jsonb) AS result`;
    return row!.result;
  }

}
