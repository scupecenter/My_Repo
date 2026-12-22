import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { MessagesService } from '../messages/messages.service';

/** Settings > Connect > Channels (M2, 2110): the channels switch and every option of it. */
@Controller()
export class ChannelsSettingsController {
  constructor(private readonly messages: MessagesService) {}

  @Get('settings/channels-features')
  async channelsSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.channelsSettingsState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/channels-features')
  async setChannelsSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.messages.setChannelsSettings(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
