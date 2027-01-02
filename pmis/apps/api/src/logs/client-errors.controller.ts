import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { RateLimiter } from '../auth/rate-limiter';
import { problems } from '../common/problem';
import { ClientErrorsService } from './client-errors.service';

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
    // eslint-disable-next-line no-control-regex -- control characters are the point of this check
    typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').slice(0, n) : '';
  const route = clip(b.route, 200).split(/[?#]/)[0] ?? '';
  return { message: clip(b.message, 500), route, stack: clip(b.stack, 4000) };
}

/**
 * Report2 opportunity 5 / F4: the receiver for POST /client-errors (already in the
 * contract; the web sender is #3409). Any signed-in session may report its own
 * client error; the report is stored by the definer door client_error_report
 * (migration 9113), which fingerprints it, raises a deduplicated in-system
 * alert past the configured threshold, and caps accepted reports at 60 per
 * user per day. Rate limited per user AND per address (two keys, the stricter
 * wait wins); the payload is validated first so junk never burns quota.
 * Personal API tokens are read-only and guest accounts are read-only, so both
 * are refused here as a second lock behind the global guard.
 */

// No controller prefix: Nest concatenates prefix and method path, so a
// 'client-errors' prefix would serve the settings doors under
// /client-errors/settings/... instead of the contract's /settings/....
@Controller()
export class ClientErrorsController {
  constructor(
    private readonly svc: ClientErrorsService,
    private readonly limiter: RateLimiter,
  ) {}

  @Post('client-errors')
  @HttpCode(202)
  async report(@Auth() auth: AuthContext, @Body() body: unknown, @Req() req: Request): Promise<{ accepted: boolean }> {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const r = sanitiseClientError(body);
    if (!r.message.trim()) throw problems.validation([{ path: '/message', code: 'required', message: 'message is required.' }]);
    const ip = auth.ip ?? req.ip ?? null;
    const keys = clientErrorRateKeys(auth.user.id, ip);
    // caps are Settings (9372); the constants are only the fallback defaults
    let perUser = PER_USER_PER_MINUTE; let perIp = PER_IP_PER_MINUTE;
    try {
      const cfg = await this.svc.caps();
      perUser = cfg?.per_user_per_minute ?? perUser;
      perIp = cfg?.per_ip_per_minute ?? perIp;
    } catch { /* defaults stand */ }
    const userWait = await this.limiter.hit(keys.user, perUser);
    const ipWait = await this.limiter.hit(keys.ip, perIp);
    const wait = Math.max(userWait, ipWait);
    if (wait) throw problems.rateLimited(wait);
    return { accepted: await this.svc.report(r.message, r.route, r.stack) };
  }

}
