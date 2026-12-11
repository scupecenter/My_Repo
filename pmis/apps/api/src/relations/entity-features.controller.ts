import { Body, Controller, Get, Headers, Param, Patch, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { EntityFeaturesService } from "./entity-features.service";

/** 0.15.924 (FR-5): the entity features (names edited in Settings). */
@Controller()
export class EntityFeaturesController {
  constructor(private readonly svc: EntityFeaturesService) {}

  @Get("entity-features")
  list(@Auth() auth: AuthContext, @Query("kind") kind?: string) {
    return this.svc.list(auth, kind || undefined);
  }

  @Patch("settings/entity-features/:code")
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
