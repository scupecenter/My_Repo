import { Body, Controller, Get, Headers, Param, Patch, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { FileSourcesService } from "./file-sources.service";

/** 0.15.923 (FR-4): the file sources (names edited in Settings) and the files of one record. */
@Controller()
export class FileSourcesController {
  constructor(private readonly svc: FileSourcesService) {}

  @Get("file-sources")
  list(@Auth() auth: AuthContext) {
    return this.svc.list(auth);
  }

  @Get("files")
  ofRecord(@Auth() auth: AuthContext, @Query("kind") kind: string, @Query("id") id: string) {
    return this.svc.ofRecord(auth, kind ?? "", id ?? "");
  }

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
