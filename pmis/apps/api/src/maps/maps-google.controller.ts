import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { MapsGoogleService } from "./maps-google.service";

/** Google Maps as a settings option (contract 0.15.9635, migration 9635). The session guard is global; the database checks the rights. The key never appears in any response here. */
@Controller()
export class MapsGoogleController {
  constructor(private readonly svc: MapsGoogleService) {}

  @Get("maps/google/status")
  status(@Auth() auth: AuthContext) {
    return this.svc.status(auth);
  }

  @Get("maps/google/geocode")
  @Header("Cache-Control", "no-store")
  geocode(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.geocode(auth, query);
  }

  @Get("maps/google/reverse")
  @Header("Cache-Control", "no-store")
  reverse(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.reverse(auth, query);
  }

  @Get("maps/google/places/autocomplete")
  @Header("Cache-Control", "no-store")
  autocomplete(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.autocomplete(auth, query);
  }

  @Get("maps/google/places/:id")
  @Header("Cache-Control", "no-store")
  place(@Auth() auth: AuthContext, @Param() params: unknown, @Query() query: unknown) {
    return this.svc.place(auth, params, query);
  }

  @Get("maps/google/route")
  @Header("Cache-Control", "no-store")
  route(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.route(auth, query);
  }

  @Get("maps/google/usage")
  @Header("Cache-Control", "no-store")
  usage(@Auth() auth: AuthContext) {
    return this.svc.usage(auth);
  }

  @Get("maps/google/tiles/:layer/:z/:x/:y")
  async tile(@Auth() auth: AuthContext, @Param() params: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.tile(auth, params);
    res.setHeader("Content-Type", r.contentType);
    // Paid tiles behind sign-in: the browser may keep its own copy, no
    // shared cache ever may (never "public").
    res.setHeader("Cache-Control", "private, max-age=86400");
    return r.body;
  }

  @Get("settings/map-google-key")
  async key(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.keyJson(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Post("settings/map-google-key/test")
  @HttpCode(200)
  testKey(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.testKey(auth, body);
  }

  @Put("settings/map-google-key")
  async saveKey(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveKey(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  // Alternative provider (migration 9994): same server-side pattern, key never returned.
  @Get("maps/alternative/status")
  altStatus(@Auth() auth: AuthContext) {
    return this.svc.altStatus(auth);
  }

  @Get("maps/alternative/geocode")
  @Header("Cache-Control", "no-store")
  altGeocode(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.altGeocode(auth, query);
  }

  @Get("maps/alternative/reverse")
  @Header("Cache-Control", "no-store")
  altReverse(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.altReverse(auth, query);
  }

  @Get("maps/alternative/places/autocomplete")
  @Header("Cache-Control", "no-store")
  altAutocomplete(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.altAutocomplete(auth, query);
  }

  @Get("maps/alternative/places/:id")
  @Header("Cache-Control", "no-store")
  altPlace(@Auth() auth: AuthContext, @Param() params: unknown) {
    return this.svc.altPlace(auth, params);
  }

  @Get("maps/alternative/route")
  @Header("Cache-Control", "no-store")
  altRoute(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.altRoute(auth, query);
  }

  @Get("maps/alternative/tiles/:z/:x/:y")
  async altTile(@Auth() auth: AuthContext, @Param() params: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.altTile(auth, params);
    res.setHeader("Content-Type", r.contentType);
    res.setHeader("Cache-Control", "private, max-age=86400");
    return r.body;
  }

  @Get("settings/map-alternative-provider")
  async altSettings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.altSettings(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Post("settings/map-alternative-provider/test")
  @HttpCode(200)
  testAlt(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.testAlt(auth, body);
  }

  @Put("settings/map-alternative-provider")
  async saveAlt(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveAlt(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
