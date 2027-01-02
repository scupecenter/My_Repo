import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ExternalGatewayService, ExternalGatewaySettingDto } from '../contractors/external-gateway.service';

/** Contract `settings` (0.15.12708, migration 12708): the contractors/vendors gateway switch (System Admin only, off by default). */
@Controller()
export class ExternalGatewaySettingsController {
  constructor(private readonly svc: ExternalGatewayService) {}

  @Get('settings/external-gateway')
  async getSetting(@Res({ passthrough: true }) res: Response): Promise<ExternalGatewaySettingDto> {
    const r = await this.svc.getSetting();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/external-gateway')
  async setSetting(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ExternalGatewaySettingDto> {
    const r = await this.svc.setSetting(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
