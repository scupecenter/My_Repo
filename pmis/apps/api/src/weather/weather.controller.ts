import { Controller, Get, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { WeatherService } from "./weather.service";

/** The weather overlay (contract tag `settings`, 0.15.2770, N-136). */
@Controller()
export class WeatherController {
  constructor(private readonly svc: WeatherService) {}

  @Get("weather/forecast")
  forecast(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.forecast(auth, query);
  }
}
