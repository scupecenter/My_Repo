import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import { Auth } from "../auth/decorators";
import type { AuthContext } from "../auth/auth.types";
import { etagHeader } from "../common/etag";
import { RelationTypesService } from "./relation-types.service";

/** The relation types of record relations, edited in Settings > Registers > Relation types (contract tag `settings`, 0.15.4996). */
@Controller()
export class RelationTypesController {
  constructor(private readonly svc: RelationTypesService) {}

  @Get("settings/relation-types")
  async get(@Auth() _auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/relation-types")
  async put(@Auth() _auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
