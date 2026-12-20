import { Controller, Get, Query } from '@nestjs/common';
import { PendingDecisionsService } from './pending-decisions.service';

/** U-02 step 1 (migration 4385): GET /me/pending-decisions, every request that waits for the caller's decision, in one list. Read only: each decision stays on its own screen. */
@Controller('me')
export class PendingDecisionsController {
  constructor(private readonly svc: PendingDecisionsService) {}

  @Get('pending-decisions')
  mine(@Query() q: unknown): Promise<{ items: unknown[]; counts: Record<string, number>; unavailable: string[] }> {
    return this.svc.mine(q);
  }
}
