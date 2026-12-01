import { Controller, Get } from '@nestjs/common';
import { Auth } from '../auth/auth.decorator';
import type { AuthContext } from '../auth/auth.types';
import { AutomationOverviewService } from './automation-overview.service';

/** WH-29 (0.15.1514): the read-only Automation overview of every automatic switch. */
@Controller('settings/automation-overview')
export class AutomationOverviewController {
  constructor(private readonly overview: AutomationOverviewService) {}

  @Get()
  get(@Auth() auth: AuthContext) {
    return this.overview.overview(auth);
  }
}
