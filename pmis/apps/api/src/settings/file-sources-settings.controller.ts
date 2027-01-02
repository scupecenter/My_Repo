import { Body, Controller, Headers, Param, Patch, Res } from "@nestjs/common";
import type { Response } from "express";
import { etagHeader } from "../common/etag";
import { FileSourcesService } from "../relations/file-sources.service";

/** 0.15.923 (FR-4): the file sources (names edited in Settings) and the files of one record. */
@Controller()
export class FileSourcesSettingsController {
  constructor(private readonly svc: FileSourcesService) {}

  @Patch("settings/file-sources/:source")
  async patch(
    @Param("source") source: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.patch(source, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
