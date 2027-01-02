import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { parseLimit } from "../common/cursor";
import { AiActionsService } from "./ai-actions.service";

/**
 * Governed AI actions (migration 999992). The AI only proposes a structured
 * Action Proposal (can_execute=false, hard); a human confirms, edits or
 * rejects it on the proposal card, or the low-risk auto policy applies, and
 * the independent ProposalExecutor runs it via the durable-job outbox as
 * the acting user. Hard-deny surfaces answer 403 with an immutable audit
 * row. The log is admin/reviewer only (403 otherwise); governance settings
 * save through admin_save_setting with a mandatory reason and If-Match.
 */
@Controller()
export class AiActionsController {
  constructor(private readonly svc: AiActionsService) {}

  @Get("ai/actions/state")
  state(@Auth() auth: AuthContext, @Query("project_id") projectId?: string) {
    return this.svc.state(auth, projectId ?? null);
  }

  @Get("ai/actions/proposals")
  list(@Auth() auth: AuthContext, @Query("project_id") projectId?: string,
    @Query("limit") limit?: string) {
    return this.svc.list(auth, projectId ?? null, parseLimit(limit));
  }

  @Post("ai/actions/proposals")
  @HttpCode(201)
  propose(@Auth() auth: AuthContext, @Body() body: unknown,
    @Headers("idempotency-key") idempotencyKey?: string) {
    return this.svc.propose(auth, body, idempotencyKey);
  }

  @Post("ai/actions/proposals/:id/confirm")
  @HttpCode(200)
  confirm(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown,
    @Headers("if-match") ifMatch?: string,
    @Headers("idempotency-key") idempotencyKey?: string) {
    return this.svc.confirm(auth, id, body, ifMatch, idempotencyKey);
  }

  @Post("ai/actions/proposals/:id/edit")
  @HttpCode(200)
  edit(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown,
    @Headers("if-match") ifMatch?: string) {
    return this.svc.edit(auth, id, body, ifMatch);
  }

  @Post("ai/actions/proposals/:id/reject")
  @HttpCode(200)
  reject(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.reject(id, body);
  }

  @Post("ai/actions/proposals/:id/undo")
  @HttpCode(200)
  undo(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown,
    @Headers("if-match") ifMatch?: string,
    @Headers("idempotency-key") idempotencyKey?: string) {
    return this.svc.undo(auth, id, body, ifMatch, idempotencyKey);
  }

  @Get("ai/actions/log")
  log(@Auth() auth: AuthContext, @Query("project_id") projectId?: string,
    @Query("limit") limit?: string) {
    return this.svc.log(auth, projectId ?? null, parseLimit(limit ?? '100'));
  }

  @Get("ai/actions/settings")
  async settings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settingsState();
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("ai/actions/settings")
  async putSettings(@Auth() auth: AuthContext, @Body() body: unknown,
    @Headers("if-match") ifMatch: string | undefined,
    @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, body, ifMatch);
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
