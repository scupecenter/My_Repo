import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { SettingsSystemService } from './settings-system.service';

/** The settings-of-settings system setting (contract 0.15.10182, migration 10182). The session guard is global; the database checks the rights. */
@Controller('settings')
export class SettingsSystemController {
  constructor(private readonly system: SettingsSystemService) {}

  @Get('system')
  async getSystem(@Res({ passthrough: true }) res: Response) {
    const r = await this.system.system();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('system')
  async setSystem(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.system.setSystem(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
