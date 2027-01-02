import { Body, Controller, Get, Headers, Param, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { VideoLinkService } from './video-link.service';

/** Video meeting link (contract tags `settings` and `registers`, migration 8031). */
@Controller()
export class VideoLinkController {
  constructor(private readonly svc: VideoLinkService) {}

  @Get('settings/video-link')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/video-link')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('meetings/:id/video-link')
  forMeeting(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.forMeeting(auth, id);
  }
}
