import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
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

  @Get('settings/external-monitoring/deliveries')
  deliveries(@Auth() auth: AuthContext, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    return this.svc.deliveriesPage(cursor, limit);
  }

  @Put('settings/external-monitoring')
  save(@Auth() auth: AuthContext, @Body() body: unknown) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    return this.svc.saveSettings(body);
  }

  @Delete('settings/external-monitoring/providers/:provider')
  deleteProvider(@Auth() auth: AuthContext, @Param('provider') provider: string, @Body() body: unknown) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    return this.svc.deleteProvider(provider, body);
  }

  /** Machine-auth inbound incident webhook; the provider secret is the credential. */
  @Post('integrations/monitoring/:provider/webhook')
  @HttpCode(200)
  providerWebhook(@Param('provider') provider: string,
    @Headers('x-monitoring-secret') secret: string | undefined, @Body() body: unknown) {
    return this.svc.providerWebhook(provider, secret, body);
  }

  @Post('settings/external-monitoring/test')
  @HttpCode(200)
  test(@Auth() auth: AuthContext) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    return this.svc.test();
  }
}
