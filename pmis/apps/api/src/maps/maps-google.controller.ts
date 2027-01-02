import { Controller, Get, Header, Param, Query, Res } from "@nestjs/common";
import { ExternalCall } from '../common/decorators';
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { MapsGoogleService } from "./maps-google.service";

/** Google Maps as a settings option (contract 0.15.9635, migration 9635). The session guard is global; the database checks the rights. The key never appears in any response here. */
@Controller()
export class MapsGoogleController {
  constructor(private readonly svc: MapsGoogleService) {}

  @Get("maps/google/status")
  status(@Auth() auth: AuthContext) {
    return this.svc.status(auth);
  }

  @ExternalCall()
  @Get("maps/google/geocode")
  @Header("Cache-Control", "no-store")
  geocode(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.geocode(auth, query);
  }

  @ExternalCall()
  @Get("maps/google/tiles/:layer/:z/:x/:y")
  async tile(@Auth() auth: AuthContext, @Param() params: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.tile(auth, params);
    res.setHeader("Content-Type", r.contentType);
    // Paid tiles behind sign-in: the browser may keep its own copy, no
    // shared cache ever may (never "public").
    res.setHeader("Cache-Control", "private, max-age=86400");
    return r.body;
  }

}
