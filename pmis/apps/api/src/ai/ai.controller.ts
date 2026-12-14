import { Body, Controller, Get, Headers, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { AiService, type AiState } from "./ai.service";

/** Contract 0.15.1661 (migration 1661): GET and PUT /settings/ai (the AI connection, access off by default: no read, no write), PUT /settings/ai/key (one provider key per provider, write-only), GET /settings/ai/calls (the per-use audit). Contract 0.15.9735 (migration 9735): PUT /settings/ai/semantic (the semantic index's per-source doors and chunking knobs). */
@Controller()
export class AiController {
  constructor(private readonly svc: AiService) {}

  @Get("settings/ai")
  async get(@Res({ passthrough: true }) res: Response): Promise<AiState> {
    const r = await this.svc.state();
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/ai")
  async set(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<AiState> {
    const r = await this.svc.set(auth, ifMatch, body);
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/ai/semantic")
  async setSemantic(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Record<string, unknown>> {
    const r = await this.svc.setSemantic(auth, ifMatch, body);
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/ai/key")
  async setKey(@Auth() auth: AuthContext, @Body() body: unknown): Promise<AiState> {
    return this.svc.setKey(auth, body);
  }

  @Get("settings/ai/calls")
  async calls(@Query("day") day: string | undefined): Promise<{ items: unknown[] }> {
    return this.svc.callsOfDay(day);
  }
}
