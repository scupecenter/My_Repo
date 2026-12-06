import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { RateLimiter } from '../auth/rate-limiter';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';

/** Burst cap per signed-in user; the address cap below is the second lock. */
const PER_USER_PER_MINUTE = 30;
/** Shared-address cap: many users behind one NAT address must not let one abusive address flood the receiver. */
const PER_IP_PER_MINUTE = 60;

/**
 * Rate-limit keys for POST /client-errors, split per user and per address
 * (the auth-service pattern): one combined user+address key lets a user
 * rotate addresses for a fresh quota, and lets many users hide one address.
 */
export function clientErrorRateKeys(userId: string, ip: string | null): { user: string; ip: string } {
  return { user: `client-errors:user:${userId}`, ip: `client-errors:ip:${ip ?? 'unknown'}` };
}

/** Untrusted browser text: clip, strip control characters, keep the route path only. */
export function sanitiseClientError(body: unknown): { message: string; route: string; stack: string } {
  const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const clip = (v: unknown, n: number): string =>
    // eslint-disable-next-line no-control-regex
    typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').slice(0, n) : '';
  const route = clip(b.route, 200).split(/[?#]/)[0] ?? '';
  return { message: clip(b.message, 500), route, stack: clip(b.stack, 4000) };
}

/**
 * Report2 opportunity 5 / F4: the receiver for POST /client-errors (already in the
 * contract; the web sender is #3409). Any signed-in session may report its own
 * client error; the report is stored by the definer door client_error_report
 * (migration 9113), which fingerprints it, raises a deduplicated in-system
 * alert past the configured threshold, and caps accepted reports at 300 per
 * user per day. Rate limited per user AND per address (two keys, the stricter
 * wait wins); the payload is validated first so junk never burns quota.
 * Personal API tokens are read-only and guest accounts are read-only, so both
 * are refused here as a second lock behind the global guard.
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
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const r = sanitiseClientError(body);
    if (!r.message.trim()) throw problems.validation([{ path: '/message', code: 'required', message: 'message is required.' }]);
    const ip = auth.ip ?? req.ip ?? null;
    const keys = clientErrorRateKeys(auth.user.id, ip);
    const userWait = await this.limiter.hit(keys.user, PER_USER_PER_MINUTE);
    const ipWait = await this.limiter.hit(keys.ip, PER_IP_PER_MINUTE);
    const wait = Math.max(userWait, ipWait);
    if (wait) throw problems.rateLimited(wait);
    const rows = await this.db.tx.$queryRaw<{ j: { accepted: boolean } }[]>`
      SELECT client_error_report(${r.message}::text, ${r.route}::text, ${r.stack}::text) AS j`;
    return { accepted: rows[0]?.j.accepted === true };
  }
}
