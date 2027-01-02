import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { BoardPackService } from "../board-pack/board-pack.service";

@Controller()
export class BoardPackSettingsController {
  constructor(private readonly svc: BoardPackService) {}
  @Get("settings/board-pack") async getSettings(@Auth() a: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings(a); res.setHeader("ETag", etagHeader(r.version)); return r; }
  @Put("settings/board-pack") async putSettings(@Auth() a: AuthContext, @Headers("if-match") m: string | undefined, @Body() b: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(a, m, b); res.setHeader("ETag", etagHeader(r.version)); return r; }
}
