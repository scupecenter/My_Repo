import { Body, Controller, Get, Headers, HttpCode, Post, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { UpdaterService } from './updater.service';

/** Contract 0.15.97031 (migration 97031): on-prem pull updater administration + host report. System Admin only, except the token-proved host report. */
@Controller()
export class UpdaterController {
  constructor(private readonly svc: UpdaterService) {}

  @Get('settings/updater')
  state(): Promise<Record<string, unknown>> { return this.svc.state(); }

  @Put('settings/updater')
  save(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> { return this.svc.saveSettings(auth, body); }

  @Post('settings/updater/approve')
  @HttpCode(201)
  approve(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> { return this.svc.approve(auth, body); }

  @Post('settings/updater/import')
  @HttpCode(201)
  importBundle(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> { return this.svc.importBundle(auth, body); }

  @Post('settings/updater/host-token')
  @HttpCode(201)
  rotateHostToken(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> { return this.svc.rotateHostToken(auth, body); }

  @Public()
  @Post('updater/claim')
  @HttpCode(200)
  hostClaim(@Headers('x-updater-token') token: string | undefined): Promise<Record<string, unknown>> { return this.svc.hostClaim(token); }

  @Public()
  @Post('updater/report')
  @HttpCode(201)
  report(@Headers('x-updater-token') token: string | undefined, @Body() body: unknown): Promise<Record<string, unknown>> { return this.svc.report(token, body); }
}
