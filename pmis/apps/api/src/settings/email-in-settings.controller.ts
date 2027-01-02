import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { EmailInService, EmailInSettingsDto } from '../security/email-in.service';

/** Contract `settings` (0.15.901, migration 0901): inbound mail staged as review drafts — the gateway door, the setting and the review. */
@Controller()
export class EmailInSettingsController {
  constructor(private readonly svc: EmailInService) {}

  @Get('settings/email-in-settings')
  async getSettings(@Res({ passthrough: true }) res: Response): Promise<EmailInSettingsDto> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/email-in-settings')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<EmailInSettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('settings/email-in-drafts')
  drafts(@Query('status') status: string | undefined, @Query('limit') limit?: string) {
    const n = limit === undefined ? undefined : Number.parseInt(limit, 10);
    return this.svc.drafts(status, Number.isFinite(n) ? n : undefined);
  }

  @Post('settings/email-in-drafts/:id/review')
  review(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.review(id, body);
  }
}
