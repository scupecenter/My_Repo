import { Body, Controller, Get, Headers, Param, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { RecordLocksService } from "./record-locks.service";

/** FR-6 step 3 (0.15.1116): locks on records of the catalogue kinds. A draft: the switch is off by default. */
@Controller()
export class RecordLocksController {
  constructor(private readonly svc: RecordLocksService) {}

  @Get("settings/record-locks")
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/record-locks")
  async putSettings(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("settings/record-locks/columns")
  columns() {
    return this.svc.columns();
  }

  @Put("settings/record-locks/columns")
  setColumn(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setColumn(auth, body);
  }

  @Get("entities/:kind/:id/lock")
  state(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string) {
    return this.svc.state(auth, kind, id);
  }

  @Put("entities/:kind/:id/lock")
  set(@Auth() auth: AuthContext, @Param("kind") kind: string, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.set(auth, kind, id, body);
  }
}
