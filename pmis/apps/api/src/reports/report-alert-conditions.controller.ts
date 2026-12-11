import { Body, Controller, Delete, Get, Headers, Param, Post, Put } from '@nestjs/common';
import { ReportAlertConditionsService } from './report-alert-conditions.service';

/**
 * C1-13 (migration 10320): advanced alert conditions for report schedules.
 * The session guard is global; the database doors check the schedule owner
 * (or a System Admin) and the settings doors check the System Admin right.
 */
@Controller('reports/alert-conditions')
export class ReportAlertConditionsController {
  constructor(private readonly svc: ReportAlertConditionsService) {}

  @Get('settings')
  getSettings() {
    return this.svc.getSettings();
  }

  @Put('settings')
  setSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setSettings(ifMatch, body);
  }

  /** Evaluate a tree against a value without saving — the editor's "test now" button. */
  @Post('test')
  test(@Body() body: unknown) {
    return this.svc.test(body);
  }

  @Get(':scheduleId')
  get(@Param('scheduleId') scheduleId: string) {
    return this.svc.get(scheduleId);
  }

  @Put(':scheduleId')
  save(@Param('scheduleId') scheduleId: string, @Body() body: unknown) {
    return this.svc.save(scheduleId, body);
  }

  @Delete(':scheduleId')
  remove(@Param('scheduleId') scheduleId: string, @Body() body: unknown) {
    return this.svc.remove(scheduleId, body);
  }

  @Post(':scheduleId/migrate-legacy')
  migrateLegacy(@Param('scheduleId') scheduleId: string, @Body() body: unknown) {
    return this.svc.migrateLegacy(scheduleId, body);
  }

  /** One evaluation by the R1-3 hourly worker (or a manual re-check). */
  @Post(':scheduleId/run')
  recordRun(@Param('scheduleId') scheduleId: string, @Body() body: unknown) {
    return this.svc.recordRun(scheduleId, body);
  }
}
