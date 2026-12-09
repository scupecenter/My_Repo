import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ContractBaselineService, ContractBaselineSettings } from './contract-baseline.service';

/** Contract `warehouse` (0.15.3270, migration 3270): the contract baseline switch of Settings > Workflow > Approval levels. */
@Controller('warehouse/contract-baseline')
export class ContractBaselineController {
  constructor(private readonly svc: ContractBaselineService) {}

  @Get('settings')
  async settings(@Res({ passthrough: true }) res: Response): Promise<ContractBaselineSettings> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ContractBaselineSettings> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
