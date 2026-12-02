import { Controller, Get, Query } from '@nestjs/common';
import { JobsOverviewService } from './jobs-overview.service';

/** U-06 step a (migration 3925): GET /me/jobs, the caller's own background jobs (exports of every kind) in one list. */
@Controller('me')
export class JobsOverviewController {
  constructor(private readonly svc: JobsOverviewService) {}

  @Get('jobs')
  mine(@Query() q: unknown): Promise<{ items: unknown[] }> {
    return this.svc.mine(q);
  }
}
