import { Body, Controller, Get, Headers, Param, Patch, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { LinkTypesService } from "./link-types.service";

/** 0.15.1763 (FR-2): the link types (names edited in Settings) and the links of one record. */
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
