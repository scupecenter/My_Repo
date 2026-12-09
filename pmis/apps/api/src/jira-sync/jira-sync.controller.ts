import { Body, Controller, Get, HttpCode, Post } from "@nestjs/common";
import { JiraSyncService } from "./jira-sync.service";

/** The Jira sync (contract tag `settings`, 0.15.7230, FT-42). Off by default; the doors need admin.settings. */
@Controller("integrations/jira")
export class JiraSyncController {
  constructor(private readonly svc: JiraSyncService) {}

  @Get("status")
  status() {
    return this.svc.getStatus();
  }

  @Get("issues")
  issues() {
    return this.svc.listIssues();
  }

  @Post("run")
  @HttpCode(200)
  run(@Body() body: unknown) {
    return this.svc.runNow(body);
  }
}
