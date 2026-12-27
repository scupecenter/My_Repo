import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ObservabilityService } from '../observability/observability.service';

/**
 * OpenTelemetry + SLOs (999698, item 79) on the existing Automation settings
 * screen: one read model (settings, readiness, SLO state, RED snapshot,
 * recent traces), the settings save through the one settings-engine door,
 * an audited manual evaluation, and trace lookup by trace_id with its
 * request / job_run / connector / dead-letter links. Reads need
 * admin.settings view; writes need admin.settings edit (the doors enforce
 * it again) and every write carries a reason. The session guard is global.
 */
@Controller('settings/observability')
export class ObservabilityController {
  constructor(private readonly svc: ObservabilityService) {}

  @Get()
  dashboard(@Auth() auth: AuthContext) {
    return this.svc.dashboard(auth);
  }

  @Put('settings')
  setSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setSettings(auth, body);
  }

  @Post('test-connection')
  testConnection(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.testConnection(auth, body);
  }

  @Post('exporter-secret')
  setExporterSecret(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setExporterSecret(auth, body);
  }

  @Delete('exporter')
  deleteExporter(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.deleteExporter(auth, body);
  }

  @Post('evaluate')
  evaluate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.evaluateNow(auth, body);
  }

  @Get('traces')
  traces(@Auth() auth: AuthContext, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.svc.tracesPage(auth, cursor, limit);
  }

  @Get('traces/:traceId')
  trace(@Auth() auth: AuthContext, @Param('traceId') traceId: string) {
    return this.svc.trace(auth, traceId);
  }
}
