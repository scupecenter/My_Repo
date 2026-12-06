import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth, Public } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { InboundService } from "./inbound.service";

/** Inbound webhooks, admin Settings > Integrations (contract tag `settings`, FT-06). */
@Controller("settings/integrations/inbound")
export class InboundAdminController {
  constructor(private readonly svc: InboundService) {}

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

  @Post("sources")
  create(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveSource(auth, undefined, body);
  }

  @Put("sources/:id")
  update(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.saveSource(auth, id, body);
  }

  @Post("sources/:id/archive")
  archive(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.archive(auth, id, body);
  }

  @Get("events")
  events(@Auth() auth: AuthContext) {
    return this.svc.events(auth);
  }
}

/**
 * The public receive. Public on purpose (the caller is another system, with no session); it is safe because it answers 404 while the switch is off, checks an
 * HMAC signature, a 5 minute timestamp window and a delivery id before it does anything, is rate limited per source and address, and can only create an in-app notice.
 */
@Controller("integrations/inbound")
export class InboundReceiveController {
  constructor(private readonly svc: InboundService) {}

  @Public()
  @Post(":key")
  @HttpCode(202)
  async receive(@Param("key") key: string, @Req() req: Request & { rawBody?: Buffer }, @Body() body: unknown) {
    const status = await this.svc.receive(key, req.ip ?? "unknown", req.headers, req.rawBody, body);
    return { status };
  }
}
