import { Body, Controller, Get, Header, HttpCode, Post } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { AiProvidersExtService } from "./ai-providers-ext.service";

/** AI providers (25): catalogue / report / mobile / inbound-link surfaces. No secret in any response. */
@Controller()
export class AiProvidersExtController {
  constructor(private readonly svc: AiProvidersExtService) {}
  @Get("ai/providers")
  catalogue() { return this.svc.catalogue(); }
  @Get("ai/providers/report")
  @Header("Cache-Control", "no-store")
  report(@Auth() auth: AuthContext) { return this.svc.report(auth); }
  @Get("ai/providers/mobile-summary")
  mobileSummary() { return this.svc.mobileSummary(); }
  @Post("ai/providers/link")
  @HttpCode(200)
  link(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.link(auth, body); }
}
