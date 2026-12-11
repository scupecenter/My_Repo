import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { NotifyAdminsCooldownDto, NotifyAdminsCooldownService } from './notify-admins-cooldown.service';

/** Contract `settings` (0.15.9640, migration 9640): GET and PUT /settings/notify-admins/cooldown, the wait between two "notify the System Admins" requests. */
@Controller('settings/notify-admins/cooldown')
export class NotifyAdminsCooldownController {
  constructor(private readonly svc: NotifyAdminsCooldownService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<NotifyAdminsCooldownDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<NotifyAdminsCooldownDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
