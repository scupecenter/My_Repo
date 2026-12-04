import { Controller, Get, Header, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DashboardThroughputService } from './dashboard-throughput.service';

@Controller('dashboard/throughput')
export class DashboardThroughputController {
  constructor(private readonly svc: DashboardThroughputService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.svc.get(auth, q); }
}
