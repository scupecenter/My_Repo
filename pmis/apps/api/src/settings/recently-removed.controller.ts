import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/auth.decorator';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { RecentlyRemovedService } from './recently-removed.service';

/** WH-29 (0.15.1515, switch 0.15.1603): the read-only "Recently removed" index of retired/inactive admin objects, OFF by default. */
@Controller('settings/recently-removed')
export class RecentlyRemovedController {
  constructor(private readonly removed: RecentlyRemovedService) {}

  @Get()
  get(@Auth() auth: AuthContext) {
    return this.removed.list(auth);
  }

  @Put()
  async setSwitch(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.removed.setSwitch(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
