import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { PmoPredictiveService } from "./pmo-predictive.service";

@Controller()
export class PmoPredictiveController {
  constructor(private readonly svc: PmoPredictiveService) {}
  @Get("pmo/risks/predictive") predictive(@Auth() a: AuthContext) { return this.svc.predictive(a); }
  @Get("pmo/control-tower") tower(@Auth() a: AuthContext) { return this.svc.tower(a); }
  @Post("pmo/control-tower") @HttpCode(201) save(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.saveException(a, b); }
  @Post("pmo/control-tower/:id/:action") @HttpCode(200) act(@Auth() a: AuthContext, @Param("id") id: string, @Param("action") action: string, @Body() b: unknown) {
    return this.svc.actException(a, id, action, b); }
}
