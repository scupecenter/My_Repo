import { Body, Controller, Get, Put } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { PmoTypeService } from "./pmo-type.service";

/** PMO type setting (PMO-13, decision PMO-D01): the effective type and the switch that changes it. */
@Controller()
export class PmoTypeController {
  constructor(private readonly svc: PmoTypeService) {}

  /** GET /settings/pmo-type: the effective type with its governance behavior and its source. */
  @Get("settings/pmo-type")
  async get(@Auth() auth: AuthContext) {
    return this.svc.get(auth);
  }

  /** PUT /settings/pmo-type: switch the type (reason, audited). Governance behavior only; nothing is lost. */
  @Put("settings/pmo-type")
  async save(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.save(auth, body);
  }
}
