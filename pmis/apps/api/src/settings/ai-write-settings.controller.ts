import { Body, Controller, Headers, HttpCode, Post, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { AiWriteService } from "../ai/ai-write.service";

/** Contract 0.15.2020 (migration 2020): the AI write side. Off by default; the model only proposes, a person approves, the existing doors execute as that person. */
@Controller()
export class AiWriteSettingsController {
  constructor(private readonly svc: AiWriteService) {}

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

}
