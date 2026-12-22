import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { JobMonitorService } from '../jobs/job-monitor.service';

/**
 * Point 26: background-job monitoring screen doors (migration 99997).
 * GET reads the monitor, PUT saves the operator controls (concurrency,
 * retry, retention, automation switch), POST retries dead mail or replays
 * dead automation events in bulk. System Admin; doors audit.
 */
@Controller('settings/job-monitor')
export class JobMonitorController {
  constructor(private readonly svc: JobMonitorService) {}

  @Get()
  monitor() {
    return this.svc.monitor();
  }

  @Put()
  save(@Body() body: unknown) {
    return this.svc.saveControls(body);
  }

  @Post()
  @HttpCode(200)
  act(@Body() body: unknown) {
    return this.svc.act(body);
  }
}
