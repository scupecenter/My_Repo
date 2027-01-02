import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import { ExternalCall } from '../common/decorators';
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { AiService, type AiState } from "../ai/ai.service";
import { AiRegistry81Service } from "../ai/ai-registry81.service";
import { AiProvidersExtService } from "../ai/ai-providers-ext.service";
import { ProblemException } from "../common/problem";

/** Contract 0.15.1661 (migration 1661): GET and PUT /settings/ai (the AI connection, access off by default: no read, no write), PUT /settings/ai/key (one provider key per provider, write-only), GET /settings/ai/calls (the per-use audit). Contract 0.15.9735 (migration 9735): PUT /settings/ai/semantic (the semantic index's per-source doors and chunking knobs). */
@Controller()
export class AiSettingsController {
  constructor(private readonly svc: AiService, private readonly registry81: AiRegistry81Service, private readonly providersExt: AiProvidersExtService) {}

  /** AI provider surfaces (25) ride this door (routes net-zero at 3260):
   * ?view=providers (catalogue incl. Bedrock/Vertex), providers-report
   * (Report Center rows, admin-checked in the service), providers-mobile
   * (Connect Mobile summary). No view = the AI state as before. */
  @Get("settings/ai")
  async get(@Auth() auth: AuthContext, @Query("view") view: string | undefined, @Res({ passthrough: true }) res: Response): Promise<unknown> {
    if (view === "providers") return this.providersExt.catalogue();
    if (view === "providers-report") { res.setHeader("Cache-Control", "no-store"); return this.providersExt.report(auth); }
    if (view === "providers-mobile") return this.providersExt.mobileSummary();
    if (view !== undefined) throw new ProblemException(422, "validation_failed", { detail: "view must be providers, providers-report or providers-mobile" });
    const r = await this.svc.state();
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/ai")
  async set(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<unknown> {
    const b = (body ?? {}) as Record<string, unknown>;
    if (b.action === "provider_link") {
      const { action: _action, ...rest } = b;
      return this.providersExt.link(auth, rest);
    }
    const r = await this.svc.set(auth, ifMatch, body);
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/ai/semantic")
  async setSemantic(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Record<string, unknown>> {
    const r = await this.svc.setSemantic(auth, ifMatch, body);
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/ai/visual")
  async setVisual(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Record<string, unknown>> {
    const r = await this.svc.setVisual(auth, ifMatch, body);
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  /** One key door (routes net-zero at 3260): PUT {provider,key,reason} sets or
   * replaces; {action:"clear",provider,reason} clears one provider key
   * (contract 0.15.999712: reason and step-up, audited; the sealed row is
   * deleted); {action:"delete_provider",provider,reason} deletes the whole
   * provider configuration. */
  @Put("settings/ai/key")
  async setKey(@Auth() auth: AuthContext, @Body() body: unknown): Promise<AiState> {
    const b = (body ?? {}) as Record<string, unknown>;
    if (b.action === "clear") return this.svc.clearKey(auth, { provider: b.provider, reason: b.reason });
    if (b.action === "delete_provider") return this.svc.deleteProvider(auth, { provider: b.provider, reason: b.reason });
    return this.svc.setKey(auth, body);
  }

  @ExternalCall()
  @Post("settings/ai/test")
  @HttpCode(200)
  async test(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.testConnection(auth, body);
  }

  @Get("settings/ai/analytics")
  async analytics(@Query("day") day: string | undefined) {
    return this.svc.analytics(day);
  }

  @ExternalCall()
  @Post("settings/ai/eval")
  @HttpCode(200)
  async evalRun(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.evalRun(auth, body);
  }

  @Get("settings/ai/eval/reviews")
  async evalReviews() {
    return this.svc.evalReviews();
  }

  @Post("settings/ai/eval/reviews/:id/decision")
  @HttpCode(200)
  async evalReviewDecide(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.evalReviewDecide(auth, id, body);
  }

  @Get("settings/ai/knowledge")
  async knowledge() {
    return this.svc.knowledgeStatus();
  }

  @Get("settings/ai/feedback/candidates")
  async feedbackCandidates() {
    return this.svc.feedbackCandidates();
  }

  @Post("settings/ai/routing/simulate")
  @HttpCode(200)
  async routingSimulate(@Body() body: unknown) {
    return this.svc.routingSimulate(body);
  }

  @Post("settings/ai/prompt-diff")
  @HttpCode(200)
  async promptDiff(@Body() body: unknown) {
    return this.svc.promptVersionDiff(body);
  }

  @Post("settings/ai/automation/simulate")
  @HttpCode(200)
  async automationSimulate(@Body() body: unknown) {
    return this.svc.automationSimulate(body);
  }

  @Get("settings/ai/calls")
  async calls(@Query("day") day: string | undefined, @Query("limit") limit: string | undefined, @Query("offset") offset: string | undefined) {
    return this.svc.callsOfDay(day, limit, offset);
  }

  /** Item 81 (decision 551): posture + citation/eval enforcement settings (flag OFF by default, can_execute=false is not a setting). */
  @Get("settings/ai/registry81")
  async registry81State() {
    return this.registry81.state();
  }

  /** Item 81: one AI run with its cited records, HITL approvals, review flags and audit rows (run owner or ai admin, enforced in ai81_run_links). */
  @Get("settings/ai/runs/:id/links")
  async runLinks(@Param("id") id: string) {
    return this.registry81.runLinks(id);
  }

  /** Item 81: the open citation review queue (admin). */
  @Get("settings/ai/review-flags")
  async reviewFlags() {
    return this.registry81.reviewFlags();
  }

  @Post("settings/ai/review-flags/:id/resolve")
  @HttpCode(200)
  async reviewResolve(@Param("id") id: string, @Body() body: { resolution?: string }) {
    return this.registry81.reviewResolve(id, String(body?.resolution ?? "").slice(0, 1000));
  }
}
