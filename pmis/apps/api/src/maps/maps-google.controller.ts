import { Controller, Get, Headers, Param, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { MapsGoogleService } from "./maps-google.service";

/** MAPS-GOOGLE-PROVIDER (contract 0.15.8900). Every route needs a signed-in person (the global guard); the settings are the section map.google of ui.features. */
@Controller("maps/google")
export class MapsGoogleController {
  constructor(private readonly svc: MapsGoogleService) {}

  @Get("status")
  status() { return this.svc.status(); }

  @Get("usage")
  usage() { return this.svc.usage(); }

  @Get("geocode")
  geocode(@Query() q: unknown, @Headers("accept-language") l: string | undefined) { return this.svc.geocode(q, l); }

  @Get("reverse")
  reverse(@Query() q: unknown, @Headers("accept-language") l: string | undefined) { return this.svc.reverse(q, l); }

  @Get("places/autocomplete")
  autocomplete(@Query() q: unknown, @Headers("accept-language") l: string | undefined) { return this.svc.autocomplete(q, l); }

  @Get("places/:placeId")
  place(@Param() p: unknown, @Query() q: unknown, @Headers("accept-language") l: string | undefined) { return this.svc.place(p, q, l); }

  @Get("route")
  route(@Query() q: unknown, @Headers("accept-language") l: string | undefined) { return this.svc.route(q, l); }

  @Get("tiles/:layer/:z/:x/:y")
  async tile(@Param() p: unknown, @Headers("accept-language") l: string | undefined, @Res() res: Response): Promise<void> {
    const t = await this.svc.tile(p, l);
    res.setHeader("Content-Type", t.type);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(t.data);
  }
}
