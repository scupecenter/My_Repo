import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { PmoAllocationService, type PmoReprioritizationStateDto } from '../pmo-allocation/pmo-allocation.service';

/** Dynamic reprioritization settings (migration 11621): stored, off by default, guarded key. */
@Controller()
export class PmoReprioritizationSettingsController {
  constructor(private readonly svc: PmoAllocationService) {}

  @Get('settings/pmo-reprioritization')
  async get(@Res({ passthrough: true }) res: Response): Promise<PmoReprioritizationStateDto> {
    const r = await this.svc.reprioritizationState();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/pmo-reprioritization')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<PmoReprioritizationStateDto> {
    const r = await this.svc.setReprioritizationSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

