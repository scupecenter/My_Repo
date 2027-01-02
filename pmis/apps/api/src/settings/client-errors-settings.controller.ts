import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { problems } from '../common/problem';
import { ClientErrorsService } from '../logs/client-errors.service';

// No controller prefix: Nest concatenates prefix and method path, so a
// 'client-errors' prefix would serve the settings doors under
// /client-errors/settings/... instead of the contract's /settings/....
@Controller()
export class ClientErrorsSettingsController {
  constructor(private readonly svc: ClientErrorsService) {}

  /** Admin settings (9372): the database door checks settings edit + reason and audits. */
  @Get('settings/client-errors')
  async settings(@Auth() auth: AuthContext) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    return this.svc.settings();
  }

  @Put('settings/client-errors')
  async saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const { reason, ...settings } = b;
    if (typeof reason !== 'string' || reason.trim().length < 3)
      throw problems.validation([{ path: '/reason', code: 'required', message: 'a reason of at least 3 characters is required.' }]);
    return this.svc.saveSettings(settings, reason);
  }

  /** Health check settings (9373): switches, thresholds and cadences; the door checks settings view/edit + reason and audits. */
  @Get('settings/health-checks')
  async healthSettings(@Auth() auth: AuthContext, @Query('view') view?: string) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    // External monitor heartbeat (12433) rides this door: ?view=external-monitor.
    if (view === 'external-monitor') return this.svc.externalMonitorSettings();
    if (view !== undefined && view !== '')
      throw problems.validation([{ path: '/view', code: 'invalid', message: 'view is external-monitor.' }]);
    return this.svc.healthSettings();
  }

  @Put('settings/health-checks')
  async saveHealthSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    if ('external_monitor' in b) {
      const inner = (typeof b.external_monitor === 'object' && b.external_monitor !== null && !Array.isArray(b.external_monitor)
        ? b.external_monitor : {}) as Record<string, unknown>;
      const { reason, ...settings } = inner;
      if (typeof reason !== 'string' || reason.trim().length < 3)
        throw problems.validation([{ path: '/external_monitor/reason', code: 'required', message: 'a reason of at least 3 characters is required.' }]);
      return this.svc.saveExternalMonitorSettings(settings, reason);
    }
    const { reason, ...settings } = b;
    if (typeof reason !== 'string' || reason.trim().length < 3)
      throw problems.validation([{ path: '/reason', code: 'required', message: 'a reason of at least 3 characters is required.' }]);
    return this.svc.saveHealthSettings(settings, reason);
  }

  @Get('settings/client-errors/alerts')
  async alerts(@Auth() auth: AuthContext) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    return this.svc.alerts();
  }

  @Post('settings/client-errors/alerts/:id/ack')
  @HttpCode(200)
  async ack(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    if (auth.apiToken || auth.state.guest) throw problems.forbidden();
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const reason = typeof b.reason === 'string' ? b.reason : '';
    if (reason.trim().length < 3)
      throw problems.validation([{ path: '/reason', code: 'required', message: 'a reason of at least 3 characters is required.' }]);
    return this.svc.ack(id, reason);
  }
}
