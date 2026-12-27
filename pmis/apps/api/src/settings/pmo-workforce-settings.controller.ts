import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { PmoAllocationService } from '../pmo-allocation/pmo-allocation.service';

@Controller()
export class PmoWorkforceSettingsController {
  constructor(private readonly svc: PmoAllocationService) {}

  @Get('settings/pmo-workforce')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.workforceState()) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/pmo-workforce')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.setWorkforceSettings(auth, ifMatch, body)) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

