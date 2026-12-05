import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { MeetingCarryService } from "./meeting-carry.service";

/** Item 29 (contract 0.15.1487): the option that allows carrying the open actions of the previous meeting, and the carry action. */
@Controller("meeting-carry-over")
export class MeetingCarryController {
  constructor(private readonly svc: MeetingCarryService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put()
  async put(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get(":id/carried-to")
  carriedTo(@Param("id") id: string) {
    return this.svc.carriedTo(id);
  }

  @Post(":id/carry")
  @HttpCode(200)
  carry(@Auth() auth: AuthContext, @Param("id") id: string) {
    return this.svc.carry(auth, id);
  }
}
