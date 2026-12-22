import { Body, Controller, Headers, Param, Patch, Res } from "@nestjs/common";
import type { Response } from "express";
import { etagHeader } from "../common/etag";
import { LinkTypesService } from "../relations/link-types.service";

/** 0.15.922 (FR-2): the link types (names edited in Settings) and the links of one record. */
@Controller()
export class LinkTypesSettingsController {
  constructor(private readonly svc: LinkTypesService) {}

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
