import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { DashboardService, dashboardParams } from './dashboard.service';
import type { Query } from '../common/query';

export const flowSettingsSchema = z.object({ enabled: z.boolean(), weeks: z.number().int().min(2).max(26), task_series: z.boolean(), reason: z.string().trim().min(3).max(1000) }).strict();
export interface FlowSettings { enabled: boolean; weeks: number; task_series: boolean; version: number }

/** DB-M: same dashboard access and filter path; all metrics are computed from existing dated facts. */
@Injectable()
export class DashboardFlowService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly dash: DashboardService) {}

  async settings(auth: AuthContext): Promise<FlowSettings> {
    await this.access.requireModuleView(auth, 'dashboard');
    return (await this.db.tx.$queryRaw<{ j: FlowSettings }[]>`SELECT flow_settings_json() AS j`)[0]!.j;
  }

  async saveSettings(_auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<FlowSettings> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(flowSettingsSchema, raw);
    return (await this.db.tx.$queryRaw<{ j: FlowSettings }[]>(Prisma.sql`SELECT admin_save_flow_settings(${b.enabled}::boolean,${b.weeks}::integer,${b.task_series}::boolean,${b.reason}::text,${version}::integer) AS j`))[0]!.j;
  }

  async get(_auth: AuthContext, q: Query) {
    await this.access.requireRegions('dashboard', 'view');
    const p = dashboardParams(q);
    await this.access.requireDashboardTab(p.view);
    const exclude = await this.dash.excludeOverrides(p);
    const config = (await this.db.tx.$queryRaw<{ j: FlowSettings }[]>`SELECT flow_settings_json() AS j`)[0]!.j;
    if (!config.enabled) return { enabled: false, config, throughput: [], cycle: [], lead: null };
    const rows = await this.dash.withSiteSet(q, () => this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT dash_flow(${p.ref_date ?? null}::date,${p.region_id ?? null}::integer,${p.cluster_code ?? null}::text,${p.scenario ?? null}::text,${p.stream ?? null}::text,${exclude}::boolean,${p.view ?? null}::text,${config.weeks}::integer) AS j`));
    return { ...rows[0]!.j, enabled: true, config };
  }
}
