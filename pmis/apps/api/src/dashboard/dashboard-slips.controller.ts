import { Controller, Get, Header, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DashboardSlipsService } from './dashboard-slips.service';

@Controller('dashboard/slips')
export class DashboardSlipsController {
  constructor(private readonly svc: DashboardSlipsService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.svc.get(auth, q); }
}
