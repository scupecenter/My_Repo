import { Controller, Headers, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../../auth/decorators';
import { SelfHealingService } from './self-healing.service';

/**
 * Signed provider feedback intake for every outbound channel (item 03,
 * migration 99990): POST /integrations/feedback/{channel} with
 * `x-feedback-signature: sha256=<hmac>` over `<timestamp>.<raw body>`
 * and `x-feedback-timestamp` (unix seconds, 5-minute window). The secret
 * is sealed in Settings and the intake is off until an admin enables it
 * and sets the secret; the raw body is read unparsed so the signature
 * covers exactly what the provider sent.
 */
@Controller('integrations/feedback')
export class FeedbackController {
  constructor(private readonly svc: SelfHealingService) {}

  @Public()
  @Post(':channel')
  @HttpCode(200)
  feedback(
    @Param('channel') channel: string,
    @Headers('x-feedback-signature') signature: string | undefined,
    @Headers('x-feedback-timestamp') timestamp: string | undefined,
    @Headers('x-feedback-provider') provider: string | undefined,
    @Req() req: Request & { rawBody?: Buffer },
  ) {
    const raw = req.rawBody?.toString('utf8') ?? JSON.stringify(req.body ?? {});
    return this.svc.feedbackWebhook(channel, raw, signature, timestamp, provider ?? 'generic');
  }
}
