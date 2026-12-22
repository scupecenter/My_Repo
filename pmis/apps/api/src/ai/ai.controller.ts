import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import { ExternalCall } from '../common/decorators';
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { AiService, type AiState } from "./ai.service";

/** Contract 0.15.1661 (migration 1661): GET and PUT /settings/ai (the AI connection, access off by default: no read, no write), PUT /settings/ai/key (one provider key per provider, write-only), GET /settings/ai/calls (the per-use audit). Contract 0.15.9735 (migration 9735): PUT /settings/ai/semantic (the semantic index's per-source doors and chunking knobs). */
@Controller()
export class AiController {
  constructor(private readonly svc: AiService) {}

  @Get("settings/ai")
  async get(@Res({ passthrough: true }) res: Response): Promise<AiState> {
    const r = await this.svc.state();
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/ai")
  async set(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<AiState> {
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

  @Put("settings/ai/key")
  async setKey(@Auth() auth: AuthContext, @Body() body: unknown): Promise<AiState> {
    return this.svc.setKey(auth, body);
  }

  /** 12411: PUT /settings/ai/embeddings-key (the independent sealed embeddings key slot, write-only). */
  @Put("settings/ai/embeddings-key")
  async setEmbeddingsKey(@Auth() auth: AuthContext, @Body() body: unknown): Promise<AiState> {
    return this.svc.setEmbeddingsKey(auth, body);
  }

  /** 12411: POST /settings/ai/embeddings-key/clear (delete the sealed embeddings key, audited). */
  @Post("settings/ai/embeddings-key/clear")
  @HttpCode(200)
  async clearEmbeddingsKey(@Auth() auth: AuthContext, @Body() body: unknown): Promise<AiState> {
    return this.svc.clearEmbeddingsKey(auth, body);
  }

  /** 12411: POST /settings/ai/embeddings/test (one fixed embeddings ping, admin + step-up,
   * external lock applies; reports the key source actually used). */
  @ExternalCall()
  @Post("settings/ai/embeddings/test")
  @HttpCode(200)
  async testEmbeddings(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.testEmbeddings(auth, body);
  }

  @ExternalCall()
  @Post("settings/ai/test")
  async test(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.testConnection(auth, body);
  }

  /** 12411: POST /settings/ai/discover-models (the saved provider's own model list, admin + step-up,
   * external lock applies; names only, saving stays the guarded config door). */
  @ExternalCall()
  @Post("settings/ai/discover-models")
  @HttpCode(200)
  async discoverModels(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.discoverModels(auth, body);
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

  @Post("ai/feedback")
  @HttpCode(200)
  async feedback(@Body() body: unknown) {
    return this.svc.feedback(body);
  }

  @Get("settings/ai/calls")
  async calls(@Query("day") day: string | undefined): Promise<{ items: unknown[] }> {
    return this.svc.callsOfDay(day);
  }
}
