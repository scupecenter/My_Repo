import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { FileProtectionSettingsService } from './file-protection-settings.service';

/** Settings > File protection (migration 12241): sanitising + quarantine settings, admin.settings, reason + If-Match + audit on save. */
@Controller('settings/file-protection')
export class FileProtectionSettingsController {
  constructor(private readonly svc: FileProtectionSettingsService) {}

  @Get()
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    void auth;
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async save(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    void auth;
    const r = await this.svc.save(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
