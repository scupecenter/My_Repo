import { Body, Controller, Get, Header, Headers, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { DashboardFlowService } from './dashboard-flow.service';

@Controller('dashboard/flow')
export class DashboardFlowController {
  constructor(private readonly svc: DashboardFlowService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.svc.get(auth, q); }
}

@Controller('settings/dashboard/flow')
export class DashboardFlowSettingsController {
  constructor(private readonly svc: DashboardFlowService) {}
  @Get()
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings(auth); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
  @Put()
  async put(@Auth() auth: AuthContext, @Headers('if-match') version: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveSettings(auth, version, body); res.setHeader('ETag', etagHeader(r.version)); return r;
  }
}
