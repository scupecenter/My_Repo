import { Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { DashboardService, dashboardParams } from './dashboard.service';
import type { Query } from '../common/query';

/** SC-18 biggest slips: same dashboard access and filter path; computed from the dated milestone facts of the pipeline. */
@Injectable()
export class DashboardSlipsService {
  constructor(private readonly access: AccessService, private readonly dash: DashboardService) {}

  async get(_auth: AuthContext, q: Query) {
    await this.access.requireRegions('dashboard', 'view');
    const p = dashboardParams(q);
    await this.access.requireDashboardTab(p.view);
    const exclude = await this.dash.excludeOverrides(p);
    const raw = Array.isArray(q.limit) ? q.limit[0] : q.limit;
    const limit = raw === undefined || raw === '' ? 200 : Number(raw);
    return this.dash.slips(q, p, exclude, Number.isInteger(limit) ? limit : -1);
  }
}
