import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { PmoGovernanceService } from "./pmo-governance.service";

@Controller()
export class PmoGovernanceController {
  constructor(private readonly svc: PmoGovernanceService) {}
  @Get("pmo/governance/authority-matrix") authorityMatrixDoor(@Auth() a: AuthContext) { return this.svc.authorityMatrixDoor(a); }
  @Get("pmo/governance/authority-route") authorityRoute(@Auth() a: AuthContext, @Query("kind") k: string, @Query("amount") amt?: string, @Query("currency") cur?: string) { return this.svc.authorityRoute(a, k, amt, cur); }
  @Get("pmo/governance/owner-map") ownerMap(@Auth() a: AuthContext) { return this.svc.ownerMap(a); }
  @Get("pmo/governance/business-cases") businessCases(@Auth() a: AuthContext) { return this.svc.listBusinessCases(a); }
  @Post("pmo/governance/business-cases") @HttpCode(201) saveBusinessCase(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.saveBusinessCase(a, b); }
  @Post("pmo/governance/appraise") @HttpCode(200) appraise(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.appraiseOnly(a, b); }
  @Get("pmo/governance/readiness") readiness(@Auth() a: AuthContext) { return this.svc.listReadiness(a); }
  @Post("pmo/governance/readiness") @HttpCode(201) saveReadiness(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.saveReadiness(a, b); }
  @Get("pmo/governance/gate-assurance") assurance(@Auth() a: AuthContext, @Query("gate_key") g?: string) { return this.svc.listAssurance(a, g); }
  @Post("pmo/governance/gate-assurance") @HttpCode(201) saveAssurance(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.saveAssurance(a, b); }
  @Get("pmo/governance/decisions") decisions(@Auth() a: AuthContext) { return this.svc.listDecisions(a); }
  @Post("pmo/governance/decisions") @HttpCode(201) saveDecision(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.saveDecision(a, b); }
  @Get("pmo/governance/workforce") workforce(@Auth() a: AuthContext, @Query("scenario") s?: string) { return this.svc.workforce(a, s); }
  @Post("pmo/governance/workforce") @HttpCode(201) saveWorkforce(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.saveWorkforce(a, b); }
  @Get("pmo/governance/goals-alignment") goals(@Auth() a: AuthContext) { return this.svc.goalsAlignment(a); }
  @Get("pmo/governance/reprioritization") reprioritization(@Auth() a: AuthContext) { return this.svc.listReprioritization(a); }
  @Post("pmo/governance/reprioritization") @HttpCode(201) propose(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.proposeReprioritization(a, b); }
  @Post("pmo/governance/reprioritization/:id/decide") @HttpCode(200) decide(@Auth() a: AuthContext, @Param("id") id: string, @Body() b: unknown) { return this.svc.decideReprioritization(a, id, b); }
}
