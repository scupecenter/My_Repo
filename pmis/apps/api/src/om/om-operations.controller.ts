import { Body, Controller, Get, Param, Post } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { OmOperationsService } from "./om-operations.service";

/** O&M operations (migration 999724, carrier 5/8) over corrective_work_orders; no parallel register. */
@Controller("om/operations")
export class OmOperationsController {
  constructor(private readonly svc: OmOperationsService) {}

  @Get("board")
  board(@Auth() auth: AuthContext) { return this.svc.board(auth); }

  @Post("faults")
  createFault(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.createFault(auth, body); }

  @Post("tickets/:id/transition")
  transition(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.transition(auth, id, body);
  }

  @Post("sla/sweep")
  slaSweep(@Auth() auth: AuthContext) { return this.svc.slaSweep(auth); }

  @Post("pm-plans")
  savePmPlan(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.savePmPlan(auth, body); }

  @Post("pm-plans/:id/generate")
  generatePm(@Auth() auth: AuthContext, @Param("id") id: string) { return this.svc.generatePm(auth, id); }

  @Post("noc-events")
  ingestNoc(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.ingestNoc(auth, body); }

  @Post("oncall-shifts")
  saveOncall(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveOncall(auth, body); }

  @Post("oncall-shifts/:id/ack")
  ackOncall(@Auth() auth: AuthContext, @Param("id") id: string) { return this.svc.ackOncall(auth, id); }

  @Post("runbooks")
  saveRunbook(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveRunbook(auth, body); }

  @Post("skills")
  saveSkill(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveSkill(auth, body); }
}
