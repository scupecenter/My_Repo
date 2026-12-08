import { Controller, Get, Header, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DashboardWaitingService } from './dashboard-waiting.service';

@Controller('dashboard/waiting')
export class DashboardWaitingController {
  constructor(private readonly svc: DashboardWaitingService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.svc.get(auth, q); }
}
