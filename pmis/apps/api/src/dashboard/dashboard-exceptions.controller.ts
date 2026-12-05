import { Controller, Get, Header } from '@nestjs/common';
import { DashboardExceptionsService } from './dashboard-exceptions.service';

@Controller('dashboard/exceptions')
export class DashboardExceptionsController {
  constructor(private readonly svc: DashboardExceptionsService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  get() { return this.svc.get(); }
}
