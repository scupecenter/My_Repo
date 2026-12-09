import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { Auth } from "../auth/decorators";
import type { AuthContext } from "../auth/auth.types";
import { etagHeader } from "../common/etag";
import { RollupFieldsService } from "./rollup-fields.service";

/** C11 (0.15.9584): the admin-defined rollup fields (read-only derived counts) and their values for a site. */
@Controller()
export class RollupFieldsController {
  constructor(private readonly svc: RollupFieldsService) {}

  @Get("rollup-fields")
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.list(auth, q);
  }

  @Get("rollup-fields/:id")
  async one(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.one(auth, id);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Post("rollup-fields")
  @HttpCode(201)
  async create(
    @Auth() auth: AuthContext,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.create(auth, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Patch("rollup-fields/:id")
  @HttpCode(200)
  async update(
    @Auth() auth: AuthContext,
    @Param("id") id: string,
    @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.update(auth, id, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("sites/:site_id/rollup-fields")
  values(@Auth() auth: AuthContext, @Param("site_id") siteId: string) {
    return this.svc.values(auth, siteId);
  }
}
