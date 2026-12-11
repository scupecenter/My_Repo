import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { SmsChannelService } from './sms-channel.service';

/** SMS as a channel of the central notifications unit (C1-6, migration 10282). */
@Controller('notifications/sms')
export class SmsChannelController {
  constructor(private readonly sms: SmsChannelService) {}

  @Get('settings')
  settings() {
    return this.sms.settings();
  }

  @Put('settings')
  async setSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.sms.setSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Post('opt-in')
  optIn(@Body() body: unknown) {
    return this.sms.optIn(body);
  }

  @Post('test')
  test(@Body() body: unknown) {
    return this.sms.test(body);
  }

  @Post('send-alert')
  sendAlert(@Body() body: unknown) {
    return this.sms.sendAlert(body);
  }

  @Post('deliveries/:id/mark')
  mark(@Param('id') id: string, @Body() body: unknown) {
    return this.sms.mark(id, body);
  }

  @Get('deliveries')
  deliveries(@Query('limit') limit: string | undefined) {
    return this.sms.deliveries(limit === undefined ? 50 : Number(limit));
  }
}
