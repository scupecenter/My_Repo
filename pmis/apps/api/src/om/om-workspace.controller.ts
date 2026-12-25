import {
  Body, Controller, Get, Header, Headers, HttpCode, Param, Patch, Post, Put, Query, Res,
} from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { problems } from "../common/problem";
import { uuidSchema } from "../common/zod";
import { OmWorkspaceService } from "./om-workspace.service";

/**
 * O&M workspace (migrations 999744-999746; #4478 and #4479 folded into
 * #4476): Portfolio/Delivery/O&M switcher and role routing, the O&M
 * dashboard inside the Dashboard engine, Site Hub (scope=om) / mobile / QR
 * field check-in, customer share links over the existing engines, the site
 * lifecycle (both doors, one mirrored state), steering/authority
 * escalation through the one Outbox, internal named-user sharing, mobile
 * delta sync and Operational Readiness/Go-No-Go/Hypercare gates. Off by
 * default; activation only from Settings; the database doors decide
 * permission. AI/Ask can_execute is hard false and external accounts are
 * blocked from Ask and lifecycle writes.
 */
@Controller()
export class OmWorkspaceController {
  constructor(private readonly svc: OmWorkspaceService) {}

  /** Switcher + role routing + O&M dashboard + settings visibility + Ask gate. */
  @Get("dashboard/om-workspace")
  @Header("Cache-Control", "no-store")
  view(@Auth() auth: AuthContext) {
    return this.svc.view(auth);
  }

  /** One lifecycle step (999749 door: om_workspace_transition). */
  @Post("dashboard/om-workspace/transition")
  @HttpCode(200)
  transition(@Body() body: unknown) {
    return this.svc.transition(body);
  }

  /** One lifecycle step (999746 door: om_lifecycle_transition, register-module gated). */
  @Post("dashboard/om-workspace/sites/:site_id/lifecycle")
  lifecycle(
    @Auth() auth: AuthContext,
    @Param("site_id") siteId: string,
    @Body() body: unknown,
  ) {
    return this.svc.lifecycle(auth, siteId, body);
  }

  /** Steering/authority escalation out, and the authority answer back in. */
  @Post("dashboard/om-workspace/escalate")
  @HttpCode(200)
  escalate(@Body() body: unknown) {
    return this.svc.escalate(body);
  }

  /** QR/mobile field check-in; the token reference is never returned. */
  @Post("dashboard/om-workspace/checkin")
  @HttpCode(200)
  checkin(@Body() body: unknown) {
    return this.svc.checkin(body);
  }

  @Get("settings/om-workspace")
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings();
    res.setHeader("ETag", etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Put("settings/om-workspace")
  async putSettings(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Get("om/workspaces")
  workspaceList() {
    return this.svc.workspaceList();
  }

  @Post("om/workspaces")
  @HttpCode(200)
  workspaceSwitch(@Body() body: unknown) {
    return this.svc.workspaceSwitch(body);
  }

  @Get("om/site-hub")
  siteHub(@Query() query: unknown) {
    return this.svc.siteHub(query);
  }

  @Get("om/mobile-delta")
  mobileDelta(@Query() query: unknown) {
    return this.svc.mobileDelta(query);
  }

  @Post("om/mobile-acks")
  @HttpCode(200)
  mobileAck(@Body() body: unknown) {
    return this.svc.mobileAck(body);
  }

  @Get("om/shares")
  sharesList(@Query() query: unknown) {
    return this.svc.sharesList(query);
  }

  @Post("om/shares")
  shareCreate(@Body() body: unknown) {
    return this.svc.shareCreate(body);
  }

  @Post("om/readiness-gates")
  readinessCreate(@Body() body: unknown) {
    return this.svc.readinessCreate(body);
  }

  @Patch("om/readiness-gates/:id")
  @HttpCode(200)
  readinessDecide(@Param("id") id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.readinessDecide(id, body);
  }
}
