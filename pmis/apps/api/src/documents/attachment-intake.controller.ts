import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { AttachmentIntakeSettingsService } from '../settings/imports-settings.service';

/** The attachment intake setting (file protection item 10): one policy per external attachment source. */
@Controller()
export class AttachmentIntakeController {
  constructor(private readonly svc: AttachmentIntakeSettingsService) {}

  @Get('settings/attachment-intake')
  async get(@Auth() _auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/attachment-intake')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
