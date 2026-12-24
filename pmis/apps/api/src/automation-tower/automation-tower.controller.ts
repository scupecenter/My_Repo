import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { AutomationTowerService } from './automation-tower.service';

/**
 * Automation Control Tower (99962): loops/jobs/connectors/escalation/health
 * and the four rule engines on the existing Automation screen. Reads need
 * admin.settings view; settings, toggle and retry need admin.settings edit
 * (the settings-engine door, database doors and the existing registry door
 * enforce it again), every write carries a reason and is audited. The
 * session guard is global. The controller lives with its service in
 * automation-tower/ (the route stays settings/automation-tower), so
 * settings/ does not import automation-tower/ back and no module cycle forms.
 */
@Controller('settings/automation-tower')
export class AutomationTowerController {
  constructor(private readonly svc: AutomationTowerService) {}

  @Get()
  tower(@Auth() auth: AuthContext) {
    return this.svc.tower(auth);
  }

  @Put('settings')
  setSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setSettings(auth, body);
  }

  @Post('jobs/toggle')
  toggleJob(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.toggleJob(auth, body);
  }

  @Post('jobs/retries')
  retry(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.retry(auth, body);
  }

  /** Run the silent-failure scan now: the monitor's retry, same audit/reason. */
  @Post('silent-scan')
  silentScan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.retry(auth, { ...(body as Record<string, unknown>), code: 'silent_failure_monitor' });
  }
}
