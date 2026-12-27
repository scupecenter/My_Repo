import { Controller, Get, Header } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { MailProviderExtService } from "./mail-provider-ext.service";

@Controller()
export class MailProviderExtController {
  constructor(private readonly svc: MailProviderExtService) {}
  @Get("mail/providers/report")
  @Header("Cache-Control", "no-store")
  report(@Auth() auth: AuthContext) { return this.svc.report(auth); }
  @Get("mail/providers/mobile-summary")
  mobileSummary() { return this.svc.mobileSummary(); }
}
