import { Body, Get, Headers, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";

/**
 * One owner for the versioned-setting controllers (jscpd
 * TOOLS4-FIND-20261215-02 wave 2): GET/PUT answer with the stored version as
 * the ETag, If-Match guards the write. Plain-route controllers extend
 * VersionedSettingController and keep only their route and service;
 * sub-path controllers extend EtagController and keep their own routes.
 */
export abstract class EtagController<S> {
  protected constructor(protected readonly svc: S) {}

  protected async withEtag<T extends { version: number }>(
    res: Response,
    result: Promise<T>,
  ): Promise<T> {
    const r = await result;
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}

export interface VersionedSettingPort<R extends { version: number }> {
  get(auth: AuthContext): Promise<R>;
  put(auth: AuthContext, ifMatch: string | undefined, body: unknown): Promise<R>;
}

export abstract class VersionedSettingController<R extends { version: number }>
  extends EtagController<VersionedSettingPort<R>> {
  @Get()
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    return this.withEtag(res, this.svc.get(auth));
  }

  @Put()
  async put(
    @Auth() auth: AuthContext,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.withEtag(res, this.svc.put(auth, ifMatch, body));
  }
}
