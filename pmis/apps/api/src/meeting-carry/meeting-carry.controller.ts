import { Body, Controller, Get, Headers, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { MeetingCarryService } from './meeting-carry.service';

/** Item 29 (contract tag `registers` and `settings`, 0.15.6021): carry the open actions of the previous meeting to this one. */
@Controller()
export class MeetingCarryController {
  constructor(private readonly svc: MeetingCarryService) {}

  @Get('settings/meeting-carry-over')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSetting();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/meeting-carry-over')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSetting(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('registers/meetings/records/:id/carry-state')
  state(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.state(auth, id);
  }

  @Post('registers/meetings/records/:id/carry-actions')
  carry(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.carry(auth, id);
  }

  @Get('registers/meetings/records/:id/carried-to')
  carriedTo(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.carriedTo(auth, id);
  }
}
