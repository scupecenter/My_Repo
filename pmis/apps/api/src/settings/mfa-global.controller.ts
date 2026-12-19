import { Body, Controller, Delete, Get, Headers, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { MfaGlobalDto, MfaGlobalService } from "./mfa-global.service";

/** Audit gap P10 (Q621; migration 9633, contract 0.15.9633): GET, PUT and DELETE /settings/security-mfa, the global MFA switch (Settings > Security > MFA). */
@Controller("settings/security-mfa")
export class MfaGlobalController {
  constructor(private readonly svc: MfaGlobalService) {}

  @Get()
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response): Promise<MfaGlobalDto> {
    const r = await this.svc.get(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<MfaGlobalDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Delete()
  async delete(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Query() query: unknown, @Res({ passthrough: true }) res: Response): Promise<MfaGlobalDto> {
    const r = await this.svc.delete(auth, ifMatch, query);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
