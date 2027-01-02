import { Body, Controller, Get, Headers, Post, Put, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth, Public } from "../auth/decorators";
import { InboundMessagingService } from "./inbound-messaging.service";
import { parseLimit } from "../common/cursor";

/** Package 45 inbound doors; webhooks are signature-verified, never trusted. */
@Controller("notifications/inbound")
export class InboundMessagingController {
  constructor(private readonly svc: InboundMessagingService) {}

  /** Meta webhook registration handshake: hub.challenge echoed only with the sealed verify token while enabled. */
  @Public()
  @Get("whatsapp")
  async whatsappVerify(
    @Query("hub.mode") mode: string, @Query("hub.verify_token") token: string,
    @Query("hub.challenge") challenge: string, @Res() res: Response,
  ) {
    const ok = await this.svc.whatsappVerify(mode ?? "", token ?? "");
    if (!ok) { res.status(403).send("verify token refused"); return; }
    res.status(200).send(String(challenge ?? ""));
  }

  @Public()
  @Post("whatsapp")
  whatsapp(@Req() req: Request & { rawBody?: Buffer }, @Headers("x-hub-signature-256") signature: string) {
    return this.svc.whatsapp(req.rawBody?.toString("utf8") ?? JSON.stringify(req.body ?? {}), signature ?? "");
  }

  @Public()
  @Post("telegram")
  telegram(@Headers("x-telegram-bot-api-secret-token") secret: string, @Body() body: Record<string, unknown>) {
    return this.svc.telegram(secret ?? "", body ?? {});
  }

  @Post("sms")
  sms(@Auth() auth: AuthContext, @Headers("x-sms-secret") secret: string,
    @Body() body: { from?: string; text?: string; message_id?: string }) {
    return this.svc.sms(auth, secret ?? "", body ?? {});
  }

  @Get("settings")
  settings(@Auth() auth: AuthContext) { return this.svc.getSettings(auth); }

  @Put("settings")
  saveSettings(@Auth() auth: AuthContext, @Body() body: Record<string, unknown>) {
    return this.svc.saveSettings(auth, body ?? {});
  }

  @Get("messages")
  messages(
    @Auth() auth: AuthContext, @Query("limit") limit?: string,
    @Query("before") before?: string, @Query("before_id") beforeId?: string,
  ) {
    return this.svc.listMessages(auth, parseLimit(limit), before, beforeId);
  }

  @Post("wipe")
  wipe(@Auth() auth: AuthContext, @Body() body: Record<string, unknown>) {
    return this.svc.wipe(auth, body ?? {});
  }

  @Post("test")
  test(@Auth() auth: AuthContext) { return this.svc.testConnection(auth); }
}
