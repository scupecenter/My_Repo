import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { RegistersCopySettingsService } from './registers-copy-settings.service';

/** Settings, Registers: the most sites one Copy to sites request may name (contract tag `settings`, migration 1415, m124). */
@Controller('settings')
export class RegistersCopySettingsController {
  constructor(private readonly svc: RegistersCopySettingsService) {}

  @Get('registers/copy')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('registers/copy')
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
