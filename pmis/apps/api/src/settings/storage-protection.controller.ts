import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { StorageProtectionSettingsService } from './storage-protection-settings.service';

/** The storage protection setting (file protection item 9): signed download links, retention and auto-delete. */
@Controller()
export class StorageProtectionController {
  constructor(private readonly svc: StorageProtectionSettingsService) {}

  @Get('settings/storage-protection')
  async get(@Auth() _auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/storage-protection')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
