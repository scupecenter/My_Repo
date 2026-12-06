import { Body, Controller, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { SearchCommentsService } from "./search-comments.service";

/** ENG-3 (contract 0.15.1445): the Settings option that includes comments in the global search. */
@Controller("settings/documents/search-comments")
export class SearchCommentsController {
  constructor(private readonly svc: SearchCommentsService) {}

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
}
