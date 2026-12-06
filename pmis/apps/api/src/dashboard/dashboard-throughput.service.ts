import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { DbService } from '../db/db.service';
import { DashboardService, dashboardParams } from './dashboard.service';
import type { Query } from '../common/query';

/** SC-09 weekly throughput per milestone: same dashboard access and filter path; computed from the dated milestone facts of the pipeline. */
@Injectable()
export class DashboardThroughputService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly dash: DashboardService) {}

  async get(_auth: AuthContext, q: Query) {
    await this.access.requireRegions('dashboard', 'view');
    const p = dashboardParams(q);
    await this.access.requireDashboardTab(p.view);
    const exclude = await this.dash.excludeOverrides(p);
    const raw = Array.isArray(q.weeks) ? q.weeks[0] : q.weeks;
    const weeks = raw === undefined || raw === '' ? 12 : Number(raw);
    const rows = await this.dash.withSiteSet(q, () => this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT dash_throughput(${p.ref_date ?? null}::date,${p.region_id ?? null}::integer,${p.cluster_code ?? null}::text,${p.scenario ?? null}::text,${p.stream ?? null}::text,${exclude}::boolean,${p.view ?? null}::text,${Number.isInteger(weeks) ? weeks : -1}::integer) AS j`));
    return rows[0]!.j;
  }
}
