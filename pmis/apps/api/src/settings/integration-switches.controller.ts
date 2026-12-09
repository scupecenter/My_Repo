import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { IntegrationSwitchesService } from './integration-switches.service';

/** Settings, Integrations: the admin switches of SMTP mail, Web Push and the background jobs (contract tag `settings`, migration 8030). */
@Controller('settings')
export class IntegrationSwitchesController {
  constructor(private readonly svc: IntegrationSwitchesService) {}

  @Get('integration-switches')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('integration-switches')
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
