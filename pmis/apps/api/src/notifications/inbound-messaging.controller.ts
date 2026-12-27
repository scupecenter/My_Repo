import { Body, Controller, Headers, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth, Public } from "../auth/decorators";
import { InboundMessagingService } from "./inbound-messaging.service";

/** Package 45 inbound doors; webhooks are signature-verified, never trusted. */
@Controller("notifications/inbound")
export class InboundMessagingController {
  constructor(private readonly svc: InboundMessagingService) {}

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
  sms(@Auth() auth: AuthContext, @Body() body: never) { return this.svc.sms(auth, body); }

  @Post("test")
  test(@Auth() auth: AuthContext) { return this.svc.testConnection(auth); }
}
