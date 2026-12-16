import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ExifReaderService, ExifSettings } from './exif-reader.service';

/** Contract `media` (0.15.2950, migration 2950): the shared EXIF reader switch of Settings > Documents > Media. */
@Controller('media/exif')
export class ExifReaderController {
  constructor(private readonly svc: ExifReaderService) {}

  @Get('settings')
  async settings(@Res({ passthrough: true }) res: Response): Promise<ExifSettings> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ExifSettings> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
