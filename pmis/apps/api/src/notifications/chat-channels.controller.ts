import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { ChatChannelsService } from './chat-channels.service';

/** Slack, Teams and WhatsApp as channels of the central notifications unit (C1-6, migration 10283). */
@Controller('notifications/channels')
export class ChatChannelsController {
  constructor(private readonly channels: ChatChannelsService) {}

  @Get('settings')
  settings() {
    return this.channels.settings();
  }

  @Put('settings')
  async setSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.channels.setSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Post('send')
  send(@Body() body: unknown) {
    return this.channels.send(body);
  }

  @Post('test')
  test(@Body() body: unknown) {
    return this.channels.test(body);
  }

  @Post('deliveries/:id/mark')
  mark(@Param('id') id: string, @Body() body: unknown) {
    return this.channels.mark(id, body);
  }

  @Get('deliveries')
  deliveries(@Query('reportKey') reportKey: string | undefined, @Query('limit') limit: string | undefined) {
    return this.channels.deliveries(reportKey, limit === undefined ? 50 : Number(limit));
  }

  @Get('prefs')
  prefs() {
    return this.channels.prefs();
  }

  @Put('prefs')
  savePref(@Body() body: unknown) {
    return this.channels.savePref(body);
  }
}
