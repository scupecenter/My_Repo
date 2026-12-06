import { Controller, Get, Query } from '@nestjs/common';
import { JobsOverviewService } from './jobs-overview.service';

/** U-06 (migration 3925): GET /me/jobs, background jobs of every kind in one list (own jobs; `scope=all` adds everyone's and the log tables for the log-read right). */
@Controller('me')
export class JobsOverviewController {
  constructor(private readonly svc: JobsOverviewService) {}

  @Get('jobs')
  mine(@Query() q: unknown): Promise<{ items: unknown[] }> {
    return this.svc.mine(q);
  }
}
