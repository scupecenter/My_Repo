import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { PmoAllocationService, type PmoAllocationSettingsDto } from '../pmo-allocation/pmo-allocation.service';

@Controller()
export class PmoAllocationSettingsController {
  constructor(private readonly svc: PmoAllocationService) {}

  @Get('settings/pmo-allocation')
  async get(@Res({ passthrough: true }) res: Response): Promise<PmoAllocationSettingsDto> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/pmo-allocation')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<PmoAllocationSettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

