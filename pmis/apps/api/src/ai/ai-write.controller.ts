import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { AiWriteService } from "./ai-write.service";

/** Contract 0.15.2020 (migration 2020): the AI write side. Off by default; the model only proposes, a person approves, the existing doors execute as that person. */
@Controller()
export class AiWriteController {
  constructor(private readonly svc: AiWriteService) {}

  @Get("ai/write")
  state() {
    return this.svc.state();
  }

  /** AI reader (9587): the per-call record cap of the multi-record path. The state read carries can_edit for the settings surface. */
  @Get("ai/reader")
  readerState() {
    return this.svc.readerState();
  }

  @Put("settings/ai/reader")
  async setReader(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setReader(auth, ifMatch, body);
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/ai/write")
  async set(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.set(auth, ifMatch, body);
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/ai/write/key")
  setKey(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setKey(auth, body);
  }

  @Get("ai/write/requests")
  async list(@Query("all") all: string | undefined, @Query("pending") pending: string | undefined) {
    return { items: await this.svc.list(all === "1" || all === "true", pending === "1" || pending === "true") };
  }

  @Post("ai/write/propose")
  @HttpCode(201)
  propose(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.propose(auth, body);
  }

  @Post("ai/write/requests/:id/approve")
  @HttpCode(200)
  approve(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.decide(auth, id, true, body);
  }

  @Post("ai/write/requests/:id/second")
  @HttpCode(200)
  second(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.second(id, body);
  }

  @Post("ai/write/requests/:id/reject")
  @HttpCode(200)
  reject(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.decide(auth, id, false, body);
  }
}
