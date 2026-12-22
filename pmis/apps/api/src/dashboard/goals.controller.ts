import { Controller, Get } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { EtagController } from "../settings/versioned-setting.controller";
import { GoalsService } from "./goals.service";

/** Goals with automatic progress (contract tag `settings`, 0.15.160). */
@Controller()
export class GoalsController extends EtagController<GoalsService> {
  constructor(svc: GoalsService) {
    super(svc);
  }

  @Get("goals/progress")
  progress(@Auth() auth: AuthContext) {
    return this.svc.progress(auth);
  }
}
