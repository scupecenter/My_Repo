import { Controller, Get, Header } from '@nestjs/common';
import { DashboardSlaService } from './dashboard-sla.service';

@Controller('dashboard/sla')
export class DashboardSlaController {
  constructor(private readonly svc: DashboardSlaService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  get() { return this.svc.get(); }
}
