import { Body, Controller, Get, HttpCode, Post } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { BoardPackService } from "./board-pack.service";

@Controller()
export class BoardPackController {
  constructor(private readonly svc: BoardPackService) {}
  @Post("pmo-reports/metrics/telecom/compute") @HttpCode(200) compute(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.computeTelecom(a, b); }
  @Get("reports/board-packs") packs(@Auth() a: AuthContext) { return this.svc.listPacks(a); }
  @Post("reports/board-packs") @HttpCode(201) render(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.renderPack(a, b); }
}
