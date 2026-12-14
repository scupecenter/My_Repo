import { Body, Controller, Get, Headers, HttpCode, Post, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { BoardPackService } from "./board-pack.service";
@Controller()
export class BoardPackController {
  constructor(private readonly svc: BoardPackService) {}
  @Get("settings/board-pack") async getSettings(@Auth() a: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings(a); res.setHeader("ETag", etagHeader(r.version)); return r; }
  @Put("settings/board-pack") async putSettings(@Auth() a: AuthContext, @Headers("if-match") m: string | undefined, @Body() b: unknown, @Res({ passthrough: true }) res: Response) {
    const r: any = await this.svc.putSettings(a, m, b); res.setHeader("ETag", etagHeader(r.version)); return r; }
  @Post("pmo-reports/metrics/telecom/compute") @HttpCode(200) compute(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.computeTelecom(a, b); }
  @Get("reports/board-packs") packs(@Auth() a: AuthContext) { return this.svc.listPacks(a); }
  @Post("reports/board-packs") @HttpCode(201) render(@Auth() a: AuthContext, @Body() b: unknown) { return this.svc.renderPack(a, b); }
}
