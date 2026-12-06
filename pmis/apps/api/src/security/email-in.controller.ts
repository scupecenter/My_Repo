import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { RateLimiter } from '../auth/rate-limiter';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { EmailInService, EmailInSettingsDto } from './email-in.service';

const PER_MINUTE = 30;

/** Contract `settings` (0.15.901, migration 0901): inbound mail staged as review drafts — the gateway door, the setting and the review. */
@Controller()
export class EmailInController {
  constructor(private readonly svc: EmailInService, private readonly limiter: RateLimiter) {}

  /**
   * The mail gateway of the workspace's dedicated inbound address posts each accepted message here. Public on purpose (the
   * caller is the gateway, not a signed-in user; it authenticates with the shared token of the mail.email_in setting).
   * Rate limited per address like the other public doors. Disabled by default; the database checks everything again.
   */
  @Public()
  @Post('email-in')
  @HttpCode(200)
  async receive(@Req() req: Request, @Body() body: unknown) {
    const wait = await this.limiter.hit(`email-in:${req.ip ?? 'unknown'}`, PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    return this.svc.receive(body);
  }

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
