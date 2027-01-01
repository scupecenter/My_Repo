import { Body, Controller, Headers, HttpCode, Logger, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/decorators';
import { RateLimiter } from '../auth/rate-limiter';
import { problems } from '../common/problem';
import { ExternalIntegrationsService } from '../integrations/external-integrations.service';
import { CalendarSyncService } from './calendar-sync.service';

/** Provider push notifications per minute per address (999810). */
const WEBHOOK_PER_MINUTE = 120;

/**
 * Calendar provider webhooks (999810, package 37): Google watch channels
 * (headers) and Microsoft Graph subscriptions (validationToken handshake +
 * clientState) for the shared calendar and per-person connections. Public
 * by necessity; the channel token hash in the database is the proof, a bad
 * or unknown channel is refused alike, and a verified notification only
 * triggers the existing pull.
 */
@Controller('integrations/calendar')
export class CalendarWebhookController {
  private readonly log = new Logger('CalendarWebhook');

  constructor(
    private readonly sync: CalendarSyncService,
    private readonly external: ExternalIntegrationsService,
    private readonly limiter: RateLimiter,
  ) {}

  @Public()
  @Post('webhook')
  @HttpCode(202)
  async webhook(
    @Query('validationToken') validationToken: string | undefined,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ accepted: number; duplicates: number } | string> {
    // Graph subscription handshake: echo the token as plain text.
    if (typeof validationToken === 'string' && validationToken) {
      res.setHeader('Content-Type', 'text/plain');
      return validationToken;
    }
    const wait = await this.limiter.hit(`calendar-webhook:${req.ip ?? 'unknown'}`, WEBHOOK_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    let result: Awaited<ReturnType<CalendarSyncService['webhookNotifications']>>;
    try {
      result = await this.sync.webhookNotifications(headers, body ?? {});
    } catch {
      // Unknown channel, bad token and disabled kind answer alike.
      throw problems.unauthenticated('The calendar webhook is not accepted.');
    }
    if (!result.notifications.length) {
      throw problems.unauthenticated('The calendar webhook is not accepted.');
    }
    let duplicates = 0;
    for (const r of result.recorded) {
      if (r.duplicate === true) { duplicates++; continue; }
      if (r.scope === 'shared') {
        await this.external.calendarWebhookPull().catch((e: unknown) => { this.log.warn(`calendar shared webhook pull failed: ${e instanceof Error ? e.message.split('\n')[0] : 'error'}`); return undefined; });
      }
    }
    return { accepted: result.recorded.length - duplicates, duplicates };
  }
}
