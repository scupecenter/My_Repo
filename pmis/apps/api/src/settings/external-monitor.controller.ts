import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { problems } from '../common/problem';
import { ExternalMonitorService } from '../integrations/external-monitor.service';

/**
 * ARCH46-21: Settings > System health > External monitoring. The database
 * doors check settings view/edit + reason and audit; URLs are sealed by the
 * service and never returned (has_* flags only).
 */
@Controller()
export class ExternalMonitorController {
  constructor(private readonly svc: ExternalMonitorService) {}

  @Get('settings/external-monitoring')
  settings(@Auth() auth: AuthContext) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    return this.svc.settings();
  }

  @Put('settings/external-monitoring')
  save(@Auth() auth: AuthContext, @Body() body: unknown) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    return this.svc.saveSettings(body);
  }

  @Post('settings/external-monitoring/test')
  @HttpCode(200)
  test(@Auth() auth: AuthContext) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    return this.svc.test();
  }
}
