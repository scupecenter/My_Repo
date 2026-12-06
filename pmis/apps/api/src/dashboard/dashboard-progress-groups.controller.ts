import { Controller, Get, Header, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DashboardProgressGroupsService } from './dashboard-progress-groups.service';

/** R2-3 (contract tag `dashboard`, 0.15.950): planned against earned progress per region or contractor. */
@Controller()
export class DashboardProgressGroupsController {
  constructor(private readonly svc: DashboardProgressGroupsService) {}

  @Get('dashboard/progress-groups')
  @Header('Cache-Control', 'no-store')
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.get(auth, q);
  }
}
