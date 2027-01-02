import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PmoDemandService } from '../pmo-demand/pmo-demand.service';

/** PMO demand settings (contract tag `settings`, PMO-02, migration 9612): the PMO type, the scoring criteria and weights, and the funding ceiling. */
@Controller('settings')
export class PmoDemandSettingsController {
  constructor(private readonly svc: PmoDemandService) {}

  @Get('pmo-demand')
  async settings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r.body;
  }

  @Put('pmo-demand')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r.body;
  }
}

