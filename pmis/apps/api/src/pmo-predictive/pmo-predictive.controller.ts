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

  // FEAT-28 prediction for failures, energy and On-Air dates
  @Get("prediction/dashboard") mlDashboard(@Auth() a: AuthContext) {
    return this.svc.mlDashboard(a); }
  @Post("prediction/models") @HttpCode(200)
  mlModel(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.mlModelSave(a, b); }
  @Post("prediction/backtest") @HttpCode(200)
  mlBacktest(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.mlBacktest(a, b); }
  @Post("prediction/score") @HttpCode(200)
  mlScore(@Auth() a: AuthContext, @Body() b: unknown) {
    return this.svc.mlScore(a, b); }
  @Post("prediction/scores/:id/decide") @HttpCode(200)
  mlDecide(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) {
    return this.svc.mlDecide(a, id, b); }
}
