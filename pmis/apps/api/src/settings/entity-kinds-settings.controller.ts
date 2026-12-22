import { Body, Controller, Headers, Param, Patch, Res } from "@nestjs/common";
import type { Response } from "express";
import { etagHeader } from "../common/etag";
import { EntityKindsService } from "../relations/entity-kinds.service";

/** 0.15.921 (FR-1): the entity kinds catalogue, read by anyone signed in, labels and active flag edited in Settings. */
@Controller()
export class EntityKindsSettingsController {
  constructor(private readonly svc: EntityKindsService) {}

  @Patch("settings/entity-kinds/:kind")
  async patch(
    @Param("kind") kind: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.patch(kind, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
