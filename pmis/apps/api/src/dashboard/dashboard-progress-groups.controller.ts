import { Controller, Get, Header, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DashboardBaselineVarianceService } from './dashboard-baseline-variance.service';
import { DashboardProgressGroupsService } from './dashboard-progress-groups.service';

/** R2-3 (contract tag `dashboard`, 0.15.950): planned against earned progress per region or contractor. */
@Controller()
export class DashboardProgressGroupsController {
  constructor(private readonly svc: DashboardProgressGroupsService, private readonly baseline: DashboardBaselineVarianceService) {}

  @Get('dashboard/progress-groups')
  @Header('Cache-Control', 'no-store')
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.get(auth, q);
  }

  /** R2-2 (contract 0.15.1440): baseline against actual per group and milestone. */
  @Get('dashboard/baseline-variance')
  @Header('Cache-Control', 'no-store')
  variance(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.baseline.get(auth, q);
  }
}
