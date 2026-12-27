import { Controller, Get, Header } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { JiraProviderExtService } from "./jira-provider-ext.service";

@Controller()
export class JiraProviderExtController {
  constructor(private readonly svc: JiraProviderExtService) {}
  @Get("jira/provider/report")
  @Header("Cache-Control", "no-store")
  report(@Auth() auth: AuthContext) { return this.svc.report(auth); }
  @Get("jira/provider/mobile-summary")
  mobileSummary() { return this.svc.mobileSummary(); }
}
