import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { MeetingsService } from '../meetings/meetings.service';

/** Settings > Connect > Meetings (M3, 2120): the meetings switch and every option of it. */
@Controller()
export class MeetingsSettingsController {
  constructor(private readonly meetings: MeetingsService) {}

  @Get('settings/meetings-features')
  async meetingsSettings(@Res({ passthrough: true }) res: Response) {
    const r = (await this.meetings.settingsState()) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/meetings-features')
  async setMeetingsSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.meetings.setSettings(auth, ifMatch, body)) as { version?: number };
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
