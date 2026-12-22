import { Controller, Get, Header, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DashboardFlowService } from './dashboard-flow.service';

@Controller('dashboard/flow')
export class DashboardFlowController {
  constructor(private readonly svc: DashboardFlowService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.svc.get(auth, q); }
}

