import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import { z } from "zod";
import { Auth } from "../auth/decorators";
import type { AuthContext } from "../auth/auth.types";
import { PmoRiskService } from "./pmo-risk.service";
import { parse } from "../common/zod";
import { RESPONSE_STATUSES, RESPONSE_STRATEGIES } from "./pmo-risk.rules";

// PMO-05 (0.15.9905): cross-project risk response, aggregation and
// exposure trend. Contract 0.15.9905, migration 9794.
//
// Routes (JWT; the response update lives at /pmo/risk-responses, not under
// /pmo/risks, so the contract has no ambiguous pair with
// /pmo/risks/{risk_id}/responses):
//   GET    /pmo/risks/aggregation            portfolio roll-up
//   GET    /pmo/risks/exposure-trend         weekly exposure series
//   GET    /pmo/risks/{risk_id}/responses    responses of one risk
//   POST   /pmo/risks/{risk_id}/responses    create a response (201)
//   PATCH  /pmo/risk-responses/{response_id} update a response (If-Match via row_version)
//   POST   /pmo/risks/exposure-snapshots    freeze today's exposure (201)
//   GET    /pmo/risks/settings              effective pmo.risk settings + pmo.type
//   PUT    /pmo/risks/settings              save pmo.risk settings (admin.settings, reason)
// Reads use the caller's risks view regions; response writes use risks
// edit; settings use admin.settings. A caller with no regions gets
// { available: false } on the reads instead of an error.

const uuid = z.string().uuid();

const aggregationQuery = z.object({
  portfolio_id: uuid.optional(),
  site_id: uuid.optional(),
  top: z.coerce.number().int().min(1).max(25).optional(),
});

const trendQuery = z.object({
  portfolio_id: uuid.optional(),
  site_id: uuid.optional(),
  weeks: z.coerce.number().int().min(4).max(52).optional(),
});

const responseCreateBody = z.object({
  strategy: z.enum(RESPONSE_STRATEGIES),
  status: z.enum(RESPONSE_STATUSES).optional(),
  owner: z.string().trim().max(200).optional().nullable(),
  due_date: z.string().date().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  portfolio_id: uuid.optional().nullable(),
  site_id: uuid.optional().nullable(),
});

const responsePatchBody = z
  .object({
    strategy: z.enum(RESPONSE_STRATEGIES).optional(),
    status: z.enum(RESPONSE_STATUSES).optional(),
    owner: z.string().trim().max(200).optional().nullable(),
    due_date: z.string().date().optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable(),
    row_version: z.number().int().positive().optional().nullable(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update." });

const snapshotBody = z.object({
  scope: z.enum(["portfolio", "site"]),
  site_id: uuid.optional().nullable(),
  portfolio_id: uuid.optional().nullable(),
});

const settingsSaveBody = z.object({
  settings: z
    .object({
      trend_weeks: z.number().int().min(4).max(52).optional(),
      snapshot_weekday: z.number().int().min(0).max(6).optional(),
      top_risks: z.number().int().min(1).max(25).optional(),
      include_closed: z.boolean().optional(),
    })
    .strict(),
  reason: z.string().trim().min(3).max(1000),
});

@Controller("pmo/risks")
export class PmoRiskController {
  constructor(private readonly service: PmoRiskService) {}

  @Get("aggregation")
  async aggregation(@Auth() auth: AuthContext, @Query() raw: unknown) {
    const q = parse(aggregationQuery, raw);
    return this.service.aggregation(
      auth,
      q.portfolio_id ?? null,
      q.site_id ?? null,
      q.top ?? null, // null: the stored pmo.risk top_risks setting decides
    );
  }

  @Get("exposure-trend")
  async exposureTrend(@Auth() auth: AuthContext, @Query() raw: unknown) {
    const q = parse(trendQuery, raw);
    return this.service.exposureTrend(
      auth,
      q.portfolio_id ?? null,
      q.site_id ?? null,
      q.weeks ?? null, // null: the stored pmo.risk trend_weeks setting decides
    );
  }

  @Get("settings")
  async settings(@Auth() auth: AuthContext) {
    return this.service.settings(auth);
  }

  @Put("settings")
  async saveSettings(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = parse(settingsSaveBody, raw);
    return this.service.saveSettings(auth, b);
  }

  @Get(":riskId/responses")
  async responses(@Auth() auth: AuthContext, @Param("riskId") riskId: string) {
    return this.service.responses(auth, parse(uuid, riskId));
  }

  @Post(":riskId/responses")
  async createResponse(
    @Auth() auth: AuthContext,
    @Param("riskId") riskId: string,
    @Body() raw: unknown,
  ) {
    const b = parse(responseCreateBody, raw);
    return this.service.createResponse(auth, parse(uuid, riskId), b);
  }

  @Post("exposure-snapshots")
  async captureSnapshot(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = parse(snapshotBody, raw);
    return this.service.captureSnapshot(auth, b);
  }

  // --- Risk appetite and reserve (9924) ---
  @Get("appetite/settings")
  async appetiteSettings() { return this.service.appetiteSettings(); }

  @Put("appetite/settings")
  async saveAppetiteSettings(@Auth() auth: AuthContext, @Body() raw: unknown) {
    const b = parse(z.object({ settings: z.record(z.string(), z.unknown()),
      reason: z.string().trim().min(3).max(1000), version: z.number().int().optional() }).strict(), raw);
    return this.service.saveAppetiteSettings(auth, b);
  }

  @Get("appetite")
  async appetite() { return this.service.appetite(); }

  @Post("appetite/:kind")
  async saveAppetite(@Auth() auth: AuthContext, @Param("kind") kind: string, @Body() raw: unknown) {
    const b = parse(z.object({ record: z.record(z.string(), z.unknown()),
      reason: z.string().trim().min(3).max(1000) }).strict(), raw);
    return this.service.saveAppetite(auth, kind, b);
  }

  @Get("appetite/check")
  async appetiteCheck(@Query() q: Record<string, unknown>) { return this.service.appetiteCheck(q); }

}

/** The response update lives at /pmo/risk-responses, not under /pmo/risks: a method path is relative to its controller prefix, so a second
 * controller carries it (a leading slash on the method path does not make it absolute). */
@Controller("pmo/risk-responses")
export class PmoRiskResponseController {
  constructor(private readonly service: PmoRiskService) {}

  @Patch(":responseId")
  async updateResponse(
    @Auth() auth: AuthContext,
    @Param("responseId") responseId: string,
    @Body() raw: unknown,
  ) {
    const b = parse(responsePatchBody, raw);
    return this.service.updateResponse(auth, parse(uuid, responseId), b);
  }
}
