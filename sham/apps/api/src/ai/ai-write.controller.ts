import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import { ExternalCall } from '../common/decorators';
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

  @Post("settings/ai/write/confirm")
  @HttpCode(200)
  async confirm(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.confirmConfig(auth, ifMatch, body);
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Post("settings/ai/write/review")
  @HttpCode(201)
  review(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.reviewMark(auth, body);
  }

  @Post("ai/write/ops-plan")
  @HttpCode(200)
  opsPlan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.opsPlan(auth, body);
  }


  @Get("ai/write/plc-external/settings")
  plcExternalSettings() {
    return this.svc.plcExternalSettings();
  }

  @Post("ai/write/plc-external/assess")
  @HttpCode(200)
  plcExternalAssess(@Body() body: unknown) {
    return this.svc.plcExternalAssess(body);
  }

  @Post("ai/write/qc")
  @HttpCode(200)
  qc(@Body() body: unknown) {
    return this.svc.qc(body);
  }

  @Post("ai/write/meeting-mail/assess")
  @HttpCode(200)
  meetingMailAssess(@Body() body: unknown) {
    return this.svc.meetingMailAssess(body);
  }

  @Post("ai/write/writing/assess")
  @HttpCode(200)
  writingAssess(@Body() body: unknown) {
    return this.svc.writingAssess(body);
  }

  @Post("ai/write/preview")
  @HttpCode(200)
  preview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.preview(auth, body);
  }

  @Post("ai/write/requests/:id/rollback-preview")
  @HttpCode(200)
  rollbackPreview(@Param("id") id: string) {
    return this.svc.rollbackPreview(id);
  }

  @Get("ai/write/requests")
  async list(@Query("all") all: string | undefined, @Query("pending") pending: string | undefined) {
    return { items: await this.svc.list(all === "1" || all === "true", pending === "1" || pending === "true") };
  }

  @ExternalCall()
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
