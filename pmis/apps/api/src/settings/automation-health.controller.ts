import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { AutomationHealthService } from './automation-health.service';

/** Report2 automation health (migration 9110): health, channels (OFF by default), delivery retry, audit fallback replay. System Admin only. */
@Controller('settings/automation')
export class AutomationHealthController {
  constructor(private readonly svc: AutomationHealthService) {}

  @Get('health')
  health() {
    return this.svc.health();
  }

  @Get('channels')
  channels() {
    return this.svc.channels();
  }

  @Put('channels')
  setChannels(@Body() body: unknown) {
    return this.svc.setChannels(body);
  }

  @Post('delivery-retry')
  @HttpCode(200)
  deliveryRetry(@Body() body: unknown) {
    return this.svc.deliveryRetry(body);
  }

  @Get('audit-fallback')
  auditFallback() {
    return this.svc.auditFallback();
  }

  @Post('audit-fallback/:id/replay')
  @HttpCode(200)
  replay(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.replayAuditFallback(id, body);
  }
}
