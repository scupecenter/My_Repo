import { Body, Controller, Delete, Get, Headers, Post, Put, Res } from "@nestjs/common";
import type { Response } from "express";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { etagHeader } from "../common/etag";
import { WeatherService } from "../weather/weather.service";

/** The weather overlay (contract tag `settings`, 0.15.2770, N-136). */
@Controller()
export class WeatherSettingsController {
  constructor(private readonly svc: WeatherService) {}

  @Get("settings/weather")
  async getConfig(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getConfig();
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Post("settings/weather/test")
  testConnection(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.testConnection(body);
  }

  @Delete("settings/weather")
  async deleteConfig(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.deleteConfig(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

  @Put("settings/weather")
  async putConfig(@Auth() auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putConfig(auth, ifMatch, body);
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }

}
