import { Controller, Get, Header, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DashboardBurnupService } from './dashboard-burnup.service';

@Controller('dashboard/burnup')
export class DashboardBurnupController {
  constructor(private readonly svc: DashboardBurnupService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.svc.get(auth, q); }
}
