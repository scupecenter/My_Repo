import { Body, Controller, Get, HttpCode, Param, Post, Put, Req } from '@nestjs/common';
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
    private readonly db: DbService,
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
      const cfg = await this.db.tx.$queryRaw<{ j: { per_user_per_minute?: number; per_ip_per_minute?: number } }[]>`SELECT client_error_settings_json() AS j`;
      perUser = cfg[0]?.j.per_user_per_minute ?? perUser;
      perIp = cfg[0]?.j.per_ip_per_minute ?? perIp;
    } catch { /* defaults stand */ }
    const userWait = await this.limiter.hit(keys.user, perUser);
    const ipWait = await this.limiter.hit(keys.ip, perIp);
    const wait = Math.max(userWait, ipWait);
    if (wait) throw problems.rateLimited(wait);
    const rows = await this.db.tx.$queryRaw<{ j: { accepted: boolean } }[]>`
      SELECT client_error_report(${r.message}::text, ${r.route}::text, ${r.stack}::text) AS j`;
    return { accepted: rows[0]?.j.accepted === true };
  }

  /** Admin settings (9372): the database door checks settings edit + reason and audits. */
  @Get('settings/client-errors')
  async settings(@Auth() auth: AuthContext) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT client_error_settings_json() AS j`;
    return rows[0]?.j ?? {};
  }

  @Put('settings/client-errors')
  async saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const { reason, ...settings } = b;
    if (typeof reason !== 'string' || reason.trim().length < 3)
      throw problems.validation([{ path: '/reason', code: 'required', message: 'a reason of at least 3 characters is required.' }]);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
      SELECT admin_set_client_error_settings(${JSON.stringify(settings)}::jsonb, ${reason}::text) AS j`;
    return rows[0]?.j ?? {};
  }

  /** Health check settings (9373): switches, thresholds and cadences; the door checks settings view/edit + reason and audits. */
  @Get('settings/health-checks')
  async healthSettings(@Auth() auth: AuthContext) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT health_check_settings_json() AS j`;
    return rows[0]?.j ?? {};
  }

  @Put('settings/health-checks')
  async saveHealthSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const { reason, ...settings } = b;
    if (typeof reason !== 'string' || reason.trim().length < 3)
      throw problems.validation([{ path: '/reason', code: 'required', message: 'a reason of at least 3 characters is required.' }]);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
      SELECT admin_set_health_check_settings(${JSON.stringify(settings)}::jsonb, ${reason}::text) AS j`;
    return rows[0]?.j ?? {};
  }

  @Get('settings/client-errors/alerts')
  /** External monitor heartbeat settings (12433, item 21): off by default; the door checks settings view/edit + reason and audits. */
  @Get('/settings/external-monitor')
  async externalMonitorSettings(@Auth() auth: AuthContext) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT external_monitor_settings_json() AS j`;
    return rows[0]?.j ?? {};
  }

  @Put('/settings/external-monitor')
  async saveExternalMonitorSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const { reason, ...settings } = b;
    if (typeof reason !== 'string' || reason.trim().length < 3)
      throw problems.validation([{ path: '/reason', code: 'required', message: 'a reason of at least 3 characters is required.' }]);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
      SELECT admin_set_external_monitor_settings(${JSON.stringify(settings)}::jsonb, ${reason}::text) AS j`;
    return rows[0]?.j ?? {};
  }

  @Get('/settings/client-errors/alerts')
  async alerts(@Auth() auth: AuthContext) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT client_error_alerts_json() AS j`;
    return rows[0]?.j ?? { items: [] };
  }

  @Post('settings/client-errors/alerts/:id/ack')
  @HttpCode(200)
  async ack(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const reason = typeof b.reason === 'string' ? b.reason : '';
    if (reason.trim().length < 3)
      throw problems.validation([{ path: '/reason', code: 'required', message: 'a reason of at least 3 characters is required.' }]);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
      SELECT client_error_ack_alert(${id}::uuid, ${reason}::text) AS j`;
    return rows[0]?.j ?? { items: [] };
  }
}
