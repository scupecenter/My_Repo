import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { OutboundService } from "../integrations/outbound.service";

/** Outbound notifications, admin Settings > Integrations (contract tag `settings`, 0.15.475, D8). */
@Controller("settings/integrations/outbound")
export class OutboundController {
  constructor(private readonly svc: OutboundService) {}

  @Get()
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.overview(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("enabled")
  async enabled(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setEnabled(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Post("destinations")
  create(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveDestination(auth, undefined, body);
  }

  @Put("destinations/:id")
  update(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.saveDestination(auth, id, body);
  }

  @Post("destinations/:id/archive")
  archive(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.archive(auth, id, body);
  }

  @Get("channels")
  channels(@Auth() auth: AuthContext) {
    return this.svc.channels(auth);
  }

  @Post("channels/custom")
  addCustomChannel(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.addCustomChannel(auth, body);
  }

  @Put("channels/:key")
  saveChannel(@Auth() auth: AuthContext, @Param("key") key: string, @Body() body: unknown) {
    return this.svc.saveChannel(auth, key, body);
  }

  @Delete("channels/:key")
  @HttpCode(200)
  deleteChannel(@Auth() auth: AuthContext, @Param("key") key: string, @Body() body: unknown) {
    return this.svc.deleteChannel(auth, key, body);
  }

  @Post("channels/:key/test-connection")
  @HttpCode(200)
  testChannel(@Auth() auth: AuthContext, @Param("key") key: string, @Body() body: unknown) {
    return this.svc.testChannel(auth, key, body);
  }

  @Post("destinations/:id/test")
  @HttpCode(200)
  test(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.test(auth, id, body);
  }

  @Post("deliveries/:id/requeue")
  @HttpCode(200)
  requeue(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.requeue(auth, id, body);
  }

  @Get("mobile-summary")
  mobileSummary(@Auth() auth: AuthContext) {
    return this.svc.mobileSummary(auth);
  }

  @Get("report-center")
  reportCenter(@Auth() auth: AuthContext) {
    return this.svc.reportCenter(auth);
  }

  @Get("deliveries")
  deliveries(@Auth() auth: AuthContext) {
    return this.svc.deliveries(auth);
  }
}
