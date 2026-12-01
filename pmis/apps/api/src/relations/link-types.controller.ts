import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { LinkTypesService } from "./link-types.service";

/** 0.15.922 (FR-2): the link types (names edited in Settings) and the links of one record. 0.15.1091 (FR-3): manual links are added and removed here. */
@Controller()
export class LinkTypesController {
  constructor(private readonly svc: LinkTypesService) {}

  @Get("link-types")
  list(@Auth() auth: AuthContext) {
    return this.svc.list(auth);
  }

  @Get("record-links")
  ofRecord(@Auth() auth: AuthContext, @Query("kind") kind: string, @Query("id") id: string) {
    return this.svc.ofRecord(auth, kind ?? "", id ?? "");
  }

  @Post("record-links")
  add(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.add(auth, body);
  }

  @Delete("record-links/:id")
  remove(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.remove(auth, id, body);
  }

  @Patch("settings/link-types/:code")
  async patch(
    @Param("code") code: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.patch(code, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
