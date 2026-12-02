import { Body, Controller, Get, Headers, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { WeatherService } from "./weather.service";

/** The weather overlay (contract tag `settings`, 0.15.2770, N-136). */
@Controller()
export class WeatherController {
  constructor(private readonly svc: WeatherService) {}

  @Get("settings/weather")
  async getConfig(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getConfig(auth);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/weather")
  async putConfig(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putConfig(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Get("weather/forecast")
  forecast(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.forecast(auth, query);
  }
}
