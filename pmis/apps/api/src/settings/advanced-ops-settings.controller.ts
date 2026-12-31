import { Body, Controller, Get, Headers, HttpCode, Post, Put, Res } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { AdvancedOpsService } from '../advanced-ops/advanced-ops.service';

/** GAP2-06..09 (migration 9120). Settings > Workflow > Advanced operations; every area off by default. */
@Controller()
export class AdvancedOpsSettingsController {
  constructor(private readonly svc: AdvancedOpsService,
              private readonly db: DbService) {}

  @Get('settings/advanced-ops')
  async settings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.getSettings(auth)) as { version?: number };
    res.setHeader('ETag', etagHeader(r.version ?? 0));
    return r;
  }

  @Put('settings/advanced-ops')
  async putSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.putSettings(ifMatch, body)) as { version?: number };
    res.setHeader('ETag', etagHeader(r.version ?? 0));
    return r;
  }

  // DOM-28 incident investigation, CAPA escalation, HSE indicators,
  // PTW stop-work. Doors are the definer functions of 202612312602.
  private async hseCall(sql: Prisma.Sql): Promise<unknown> {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
    return r[0]?.j;
  }

  @Get('settings/hse-incident/dashboard')
  hseDashboard() {
    return this.hseCall(Prisma.sql`SELECT hse_incident_dashboard_json() AS j`);
  }

  @HttpCode(200)
  @Post('settings/hse-incident/action')
  hseAction(@Body() body: unknown) {
    const b = parse(z.object({
      action: z.enum(['auto_open', 'capa_tick', 'compute_indicators', 'stop_work']),
      reason: z.string().trim().min(3).max(1000),
    }).passthrough(), body) as Record<string, unknown>;
    const { action, reason, ...payload } = b;
    const p = JSON.stringify(payload);
    if (action === 'capa_tick') {
      return this.hseCall(Prisma.sql`SELECT capa_overdue_tick() AS j`);
    }
    if (action === 'auto_open') {
      return this.hseCall(Prisma.sql`SELECT incident_auto_open(${p}::jsonb, ${String(reason)}::text) AS j`);
    }
    if (action === 'compute_indicators') {
      return this.hseCall(Prisma.sql`SELECT hse_indicators_compute(${p}::jsonb, ${String(reason)}::text) AS j`);
    }
    return this.hseCall(Prisma.sql`SELECT ptw_stop_work(${p}::jsonb, ${String(reason)}::text) AS j`);
  }
}
