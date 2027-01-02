import { Body, Controller, Delete, Get, Headers, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { CalendarSyncService } from "./calendar-sync.service";

/** Admin, Settings > SLA and time > Calendar (contract tag `settings`, 0.15.1620, N-087). */
@Controller("settings/calendar-sync")
export class CalendarSyncAdminController {
  constructor(private readonly svc: CalendarSyncService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.adminState();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.adminSet(ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("apps/:provider")
  setApp(@Param("provider") provider: string, @Body() body: unknown) {
    return this.svc.adminSetApp(provider, body);
  }

  @Delete("apps/:provider")
  clearApp(@Param("provider") provider: string, @Body() body: unknown) {
    return this.svc.adminClearApp(provider, body);
  }

  /** Connection test: configured, secret decrypts, redirect address set, provider answers. No secret leaves. */
  @Post("apps/:provider/test")
  testApp(@Param("provider") provider: string) {
    return this.svc.adminTest(provider);
  }
}

/** A person's own calendar connections (contract tag `notifications`, 0.15.1620, N-087). */
@Controller("me/calendar-sync")
export class CalendarSyncMeController {
  constructor(private readonly svc: CalendarSyncService) {}

  @Get()
  state() {
    return this.svc.myState();
  }

  @Get("events")
  events(@Query() query: Record<string, unknown>) {
    return this.svc.myEvents(query);
  }

  /** The browser comes back here from the provider's consent page (a signed-in redirect, not a webhook). */
  @Get("callback")
  async callback(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>, @Res() res: Response) {
    res.redirect(302, await this.svc.callback(auth, query));
  }

  @Post(":provider/connect")
  connect(@Auth() auth: AuthContext, @Param("provider") provider: string) {
    return this.svc.connect(auth, provider);
  }

  @Delete(":provider")
  disconnect(@Param("provider") provider: string) {
    return this.svc.disconnect(provider);
  }

  /** Connection test for my own connected calendar (refresh + read), and sync now. */
  @Post(":provider/test")
  test(@Auth() auth: AuthContext, @Param("provider") provider: string) {
    return this.svc.myTest(auth, provider);
  }

  @Post(":provider/sync")
  syncNow(@Auth() auth: AuthContext, @Param("provider") provider: string) {
    return this.svc.syncNow(auth, provider);
  }
}
