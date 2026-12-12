import { Body, Controller, Get, Headers, Param, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { HandoverService } from './handover.service';

/** G-14 (contract 0.15.3621, migration 3621): handover package auto-generation. The database checks the rights. */
@Controller()
export class HandoverController {
  constructor(private readonly svc: HandoverService) {}

  @Get('settings/handover-autogen')
  async getSetting(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSetting();
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Put('settings/handover-autogen')
  async putSetting(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSetting(ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version)));
    return r;
  }

  @Get('library/handover/:siteId')
  packageOf(@Param('siteId') siteId: string) {
    return this.svc.packageOf(siteId);
  }

  @Put('library/generated/:id/edit')
  edit(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.edit(id, body);
  }
}
