import { Controller, Get, Header, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DashboardPartnersService } from './dashboard-partners.service';

@Controller('dashboard/partners')
export class DashboardPartnersController {
  constructor(private readonly svc: DashboardPartnersService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.svc.get(auth, q); }
}
