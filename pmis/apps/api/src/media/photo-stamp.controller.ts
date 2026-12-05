import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PhotoStampService, StampSettings } from './photo-stamp.service';

/** Contract `media` (0.15.2570, migration 2570): the photo stamp settings of Settings > Documents > Media. */
@Controller('media/stamp')
export class PhotoStampController {
  constructor(private readonly svc: PhotoStampService) {}

  @Get('settings')
  async settings(@Res({ passthrough: true }) res: Response): Promise<StampSettings> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<StampSettings> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
