import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../auth/decorators';
import { RateLimiter } from '../auth/rate-limiter';
import { problems } from '../common/problem';
import { EmailInService } from './email-in.service';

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

}
