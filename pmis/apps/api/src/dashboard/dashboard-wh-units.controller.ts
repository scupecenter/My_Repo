import { Controller, Get, Header } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { DashboardWhUnitsService } from './dashboard-wh-units.service';

@Controller('dashboard/wh-units')
export class DashboardWhUnitsController {
  constructor(private readonly svc: DashboardWhUnitsService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  get(@Auth() auth: AuthContext) { return this.svc.get(auth); }
}
