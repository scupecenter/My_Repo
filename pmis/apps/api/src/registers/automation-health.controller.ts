import { Controller, Get, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { AutomationHealthService } from './automation-health.service';

/** Automation and links health (contract tag `settings`, 0.15.1762, S4). Read only, System Admin. */
@Controller('settings/automation-health')
export class AutomationHealthController {
  constructor(private readonly svc: AutomationHealthService) {}

  @Get()
  health(@Auth() auth: AuthContext, @Query() q: unknown) {
    return this.svc.health(auth, q);
  }
}
