import { Body, Controller, Get, Headers, HttpCode, Post, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { UpdaterService } from './updater.service';

/** On-prem pull updater (999673): admin settings/commands + host claim/report doors. */
@Controller()
export class UpdaterController {
  constructor(private readonly svc: UpdaterService) {}

  @Get('settings/updater')
  state() { return this.svc.state(); }

  @Put('settings/updater/settings')
  saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveSettings(auth, body); }

  @Post('settings/updater/commands')
  @HttpCode(201)
  command(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.command(auth, body); }

  @Post('settings/updater/host-token')
  @HttpCode(200)
  rotateHostToken(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.rotateHostToken(auth, body); }

  /** Host service doors: no user session; the bearer token hash is checked in SQL. */
  @Public()
  @Post('settings/updater/host/claims')
  @HttpCode(200)
  hostClaim(@Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    return this.svc.hostClaim(authorization, body);
  }

  @Public()
  @Post('settings/updater/host/reports')
  @HttpCode(200)
  hostReport(@Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    return this.svc.hostReport(authorization, body);
  }
}
