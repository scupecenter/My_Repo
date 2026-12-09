import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { HseIncidentsService } from './hse-incidents.service';

/** The HSE incident module (contract tag `hse`, migration 2300). Off by default: every route except the config and the Settings pair answers 404 while off. */
@Controller('hse/incidents')
export class HseIncidentsController {
  constructor(private readonly svc: HseIncidentsService) {}

  @Get('config')
  config() {
    return this.svc.config();
  }

  @Get('rates')
  rates(@Query() q: unknown) {
    return this.svc.rates(q);
  }

  @Get('exposure')
  exposure(@Query() q: unknown) {
    return this.svc.exposure(q);
  }

  @Put('exposure')
  @HttpCode(200)
  setExposure(@Body() body: unknown) {
    return this.svc.setExposure(body);
  }

  @Delete('exposure/:id')
  @HttpCode(204)
  removeExposure(@Param('id') id: string) {
    return this.svc.removeExposure(id);
  }

  @Get('settings')
  settings() {
    return this.svc.getSettings();
  }

  @Put('settings')
  @HttpCode(200)
  putSettings(@Auth() auth: AuthContext, @Body() body: unknown, @Headers('if-match') ifMatch: string | undefined) {
    return this.svc.putSettings(auth, body, ifMatch);
  }
}
