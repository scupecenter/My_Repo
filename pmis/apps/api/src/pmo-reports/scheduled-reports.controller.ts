import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ScheduledReportsService } from './scheduled-reports.service';

/**
 * Scheduled PMO reports (contract 0.15.9649, migration 9649): the caller's schedules and runs. Opening the schedules also
 * runs the caller's due schedules in that same request. A run stores the computed snapshot; no mail is sent and no file is
 * written here — delivery is the separate export item.
 */
@Controller('pmo-reports')
export class ScheduledReportsController {
  constructor(private readonly svc: ScheduledReportsService) {}

  @Get('schedules')
  async listSchedules(@Auth() auth: AuthContext) {
    await this.svc.runDue(auth);
    return this.svc.list();
  }

  @Put('schedules')
  saveSchedule(@Body() body: unknown) {
    return this.svc.save(body);
  }

  @Delete('schedules/:id')
  removeSchedule(@Param('id') id: string) {
    return this.svc.remove(id);
  }

  @Post('schedules/:id/run')
  @HttpCode(200)
  runSchedule(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.runNow(auth, id);
  }

  @Get('runs')
  runs() {
    return this.svc.runs();
  }

  @Get('runs/:id')
  run(@Param('id') id: string) {
    return this.svc.run(id);
  }
}
