import { Controller, Param, Post } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { PmSchedulesService } from "./pm-schedules.service";

/** Recurring preventive-maintenance schedules that create drafts only (contract tag `settings`, 0.15.161). */
@Controller()
export class PmSchedulesController {
  constructor(private readonly svc: PmSchedulesService) {}

  @Post("pm-schedules/:id/generate")
  generate(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.generate(auth, id);
  }
}
