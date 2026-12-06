import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { Gap2OpsService } from "./gap2-ops.service";

/** GAP2-12..18 operations automation (migration 9121). The session guard is global; the database checks the rights. */
@Controller()
export class Gap2OpsController {
  constructor(private readonly svc: Gap2OpsService) {}

  @Get("settings/gap2-ops")
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/gap2-ops")
  async put(@Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Post("warehouse/reorder/auto-purchase-requests")
  @HttpCode(200)
  autoPurchaseRequests(@Auth() auth: AuthContext) {
    return this.svc.autoPurchaseRequests(auth);
  }

  @Post("pm-schedules/auto-generate")
  @HttpCode(200)
  autoWorkOrders(@Auth() auth: AuthContext) {
    return this.svc.autoWorkOrders(auth);
  }

  @Get("settings/report-subscriptions")
  subscriptions(@Query("schedule_id") scheduleId?: string) {
    return this.svc.subscriptions(scheduleId);
  }

  @Post("settings/report-subscriptions")
  @HttpCode(200)
  saveSubscription(@Body() body: unknown) {
    return this.svc.saveSubscription(body);
  }

  @Post("settings/report-subscriptions/:scheduleId/deliver")
  @HttpCode(200)
  deliverReport(@Param("scheduleId") scheduleId: string, @Body() body: unknown) {
    return this.svc.deliverReport(scheduleId, body);
  }

  @Post("gap2/client-errors")
  @HttpCode(202)
  reportClientError(@Body() body: unknown) {
    return this.svc.reportClientError(body);
  }

  @Get("settings/client-errors")
  clientErrors() {
    return this.svc.clientErrors();
  }

  @Post("settings/client-errors/:id/ack")
  @HttpCode(200)
  ackClientError(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.ackClientError(id, body);
  }

  @Get("settings/sandbox")
  sandboxList() {
    return this.svc.sandboxList();
  }

  @Post("settings/sandbox")
  @HttpCode(201)
  sandboxCreate(@Body() body: unknown) {
    return this.svc.sandboxCreate(body);
  }

  @Post("settings/sandbox/:id/test")
  @HttpCode(200)
  sandboxTest(@Param("id") id: string) {
    return this.svc.sandboxTest(id);
  }

  @Post("settings/sandbox/:id/promote")
  @HttpCode(200)
  sandboxPromote(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.sandboxPromote(id, body);
  }

  @Post("settings/sandbox/:id/reject")
  @HttpCode(200)
  sandboxReject(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.sandboxReject(id, body);
  }

  @Get("settings/retention-legal")
  retention() {
    return this.svc.retention();
  }

  @Post("settings/retention-legal/holds")
  @HttpCode(200)
  saveHold(@Body() body: unknown) {
    return this.svc.saveHold(body);
  }

  @Post("settings/retention-legal/scan")
  @HttpCode(200)
  retentionScan() {
    return this.svc.retentionScan();
  }

  @Post("settings/retention-legal/queue/:id/delete")
  @HttpCode(200)
  retentionDelete(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.retentionDelete(id, body);
  }
}
