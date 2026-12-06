import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { RateLimiter } from '../auth/rate-limiter';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';

const PER_MINUTE = 30;

/** Untrusted browser text: clip, strip control characters, keep the route path only. */
export function sanitiseClientError(body: unknown): { message: string; route: string; stack: string } {
  const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const clip = (v: unknown, n: number): string =>
    typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').slice(0, n) : '';
  const route = clip(b.route, 200).split(/[?#]/)[0] ?? '';
  return { message: clip(b.message, 500), route, stack: clip(b.stack, 4000) };
}

/**
 * Report2 opportunity 5 / F4: the receiver for POST /client-errors (already in the
 * contract; the web sender is #3409). Any signed-in session may report its own
 * client error; the report is stored by the definer door client_error_report
 * (migration 9113), which fingerprints it and raises a deduplicated in-system
 * alert past the configured threshold. Rate limited per user and address.
 */
@Controller('client-errors')
export class ClientErrorsController {
  constructor(
    private readonly db: DbService,
    private readonly limiter: RateLimiter,
  ) {}

  @Post()
  @HttpCode(202)
  async report(@Auth() auth: AuthContext, @Body() body: unknown, @Req() req: Request): Promise<{ accepted: boolean }> {
    const wait = await this.limiter.hit(`client-errors:${auth.user.id}:${req.ip ?? 'unknown'}`, PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    const r = sanitiseClientError(body);
    if (!r.message.trim()) throw problems.validation([{ path: '/message', code: 'required', message: 'message is required.' }]);
    const rows = await this.db.tx.$queryRaw<{ j: { accepted: boolean } }[]>`
      SELECT client_error_report(${r.message}::text, ${r.route}::text, ${r.stack}::text) AS j`;
    return { accepted: rows[0]?.j.accepted === true };
  }
}
