import {
  Body, Controller, Get, Headers, HttpCode, Put, Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { StepUpService } from '../auth/step-up.service';
import { etagHeader } from '../common/etag';
import { PortalService } from '../contractors/portal.service';

/**
 * Contractors/vendors portal settings doors (carrier 2, migration 12730),
 * confined under settings/ like every settings controller; routes and
 * permissions are the portal workspace's, all off until activation.
 */
@Controller()
export class ContractorsPortalSettingsController {
  constructor(
    private readonly svc: PortalService,
    private readonly stepUp: StepUpService,
  ) {}

  @Get('settings/contractors-portal')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const s = await this.svc.settings();
    res.setHeader('ETag', etagHeader(s.version));
    return s;
  }

  @Get('settings/contractors/portal')
  async getSettingsAlias(@Res({ passthrough: true }) res: Response) {
    return this.getSettings(res);
  }

  @Put('settings/contractors-portal')
  @HttpCode(200)
  async putSettings(
    @Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response,
  ) {
    await this.stepUp.require(auth);
    const s = await this.svc.saveSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(s.version));
    return s;
  }
}
