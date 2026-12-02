import { Body, Controller, Get, Headers, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import type { Query as Q } from '../common/query';
import { TimelapseService, TimelapseSettings } from './timelapse.service';

/** Contract `media` (0.15.2550, migration 2550): the photo timelapse of one site and its settings. */
@Controller('media/timelapse')
export class TimelapseController {
  constructor(private readonly svc: TimelapseService) {}

  @Get('settings')
  async settings(@Res({ passthrough: true }) res: Response): Promise<TimelapseSettings> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<TimelapseSettings> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get()
  frames(@Query() q: Q) {
    return this.svc.frames(q);
  }
}
