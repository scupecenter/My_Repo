import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { problems } from '../common/problem';
import { Prisma } from '../generated/prisma/client';
import { DbCallService } from '../db/db-call.service';

/**
 * API performance measurement settings, per-route percentiles and aggregated
 * alerts (migration 11987). The database doors check settings view/edit, the
 * reason and the audit row; this controller adds no right of its own and
 * keeps personal API tokens and guest accounts out, like the client-error
 * settings doors in the same carrier.
 */
@Controller('settings/api-perf')
export class ApiPerfController {
  constructor(private readonly db: DbCallService) {}

  private guard(auth: AuthContext): void {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
  }

  private reasonOf(body: unknown): { reason: string; settings: Record<string, unknown> } {
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const { reason, ...settings } = b;
    if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 1000)
      throw problems.validation([{ path: '/reason', code: 'required', message: 'a reason of 3 to 1000 characters is required.' }]);
    return { reason, settings };
  }

  /** Settings, the per-route p50/p95/p99 summary over the window, and the open aggregated alerts. */
  @Get()
  async summary(@Auth() auth: AuthContext, @Query('window_hours') windowHours?: string) {
    this.guard(auth);
    const hours = Math.min(2160, Math.max(1, Math.trunc(Number(windowHours)) || 24));
    const rows = await this.db.rows<{ j: Record<string, unknown> }>(Prisma.sql`
      SELECT perf_summary_json(${hours}::integer) AS j`);
    return rows[0]?.j ?? { settings: {}, routes: [], alerts: [] };
  }

  @Put()
  async saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    this.guard(auth);
    const { reason, settings } = this.reasonOf(body);
    const rows = await this.db.rows<{ j: Record<string, unknown> }>(Prisma.sql`
      SELECT admin_set_perf_settings(${JSON.stringify(settings)}::jsonb, ${reason}::text) AS j`);
    return rows[0]?.j ?? {};
  }

  @Post('alerts/:id/ack')
  @HttpCode(200)
  async ack(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    this.guard(auth);
    const { reason } = this.reasonOf(body);
    const rows = await this.db.rows<{ j: Record<string, unknown> }>(Prisma.sql`
      SELECT perf_ack_alert(${id}::uuid, ${reason}::text) AS j`);
    return rows[0]?.j ?? { alerts: [] };
  }
}
