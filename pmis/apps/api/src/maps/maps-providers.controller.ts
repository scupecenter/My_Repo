import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import { ExternalCall } from "../common/decorators";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { MapsProvidersService } from "./maps-providers.service";

/** Maps providers 26+46: catalogue, settings lifecycle, and the unified geocode/reverse/places/route doors. Secrets never appear in any response. */
@Controller()
export class MapsProvidersController {
  constructor(private readonly svc: MapsProvidersService) {}

  @Get("maps/providers")
  catalogue(@Auth() auth: AuthContext) { return this.svc.catalogue(auth); }

  @ExternalCall()
  @Get("maps/providers/geocode")
  @Header("Cache-Control", "no-store")
  geocode(@Auth() auth: AuthContext, @Query() query: unknown) { return this.svc.geocode(auth, query); }

  @ExternalCall()
  @Get("maps/providers/reverse")
  @Header("Cache-Control", "no-store")
  reverse(@Auth() auth: AuthContext, @Query() query: unknown) { return this.svc.reverse(auth, query); }

  @ExternalCall()
  @Get("maps/providers/places")
  @Header("Cache-Control", "no-store")
  places(@Auth() auth: AuthContext, @Query() query: unknown) { return this.svc.places(auth, query); }

  @ExternalCall()
  @Get("maps/providers/route")
  @Header("Cache-Control", "no-store")
  route(@Auth() auth: AuthContext, @Query() query: unknown) { return this.svc.route(auth, query); }

  @ExternalCall()
  @Get("maps/providers/tiles/:provider/:z/:x/:y")
  @Header("Cache-Control", "private, max-age=3600")
  async tile(@Auth() auth: AuthContext, @Param() params: unknown, @Res() res: Response) {
    const t = await this.svc.tile(auth, params);
    res.setHeader("Content-Type", t.contentType);
    res.setHeader("X-Map-Attribution", t.attribution);
    res.send(t.body);
  }

  @Post("maps/providers/link")
  @HttpCode(200)
  link(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.link(auth, body); }

  @Get("maps/providers/report")
  @Header("Cache-Control", "no-store")
  report(@Auth() auth: AuthContext) { return this.svc.report(auth); }

  @Get("maps/providers/mobile-summary")
  mobileSummary(@Auth() auth: AuthContext) { return this.svc.mobileSummary(auth); }

  @Put("settings/maps-providers/:provider")
  async save(@Auth() auth: AuthContext, @Param() params: unknown, @Headers("if-match") ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.save(auth, params, ifMatch, body) as { version?: number };
    if (typeof r.version === "number") res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @ExternalCall()
  @Post("settings/maps-providers/:provider/test")
  @HttpCode(200)
  test(@Auth() auth: AuthContext, @Param() params: unknown, @Body() body: unknown) { return this.svc.test(auth, params, body); }

  @Post("settings/maps-providers/:provider/activate")
  @HttpCode(200)
  activate(@Auth() auth: AuthContext, @Param() params: unknown) { return this.svc.activate(auth, params); }

  @Post("settings/maps-providers/:provider/deactivate")
  @HttpCode(200)
  deactivate(@Auth() auth: AuthContext, @Param() params: unknown) { return this.svc.deactivate(auth, params); }

  @Delete("settings/maps-providers/:provider")
  remove(@Auth() auth: AuthContext, @Param() params: unknown) { return this.svc.remove(auth, params); }
}
