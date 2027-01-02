import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, ExternalCall } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { downloadHeaders } from '../documents/naming';
import { AutomationSuiteService } from '../automation-suite/automation-suite.service';

/** AUTO-02/03/04 (migration 12701): predictive SLA alerts with one-tap approval,
 * zero-touch compliance packs, nightly PMIS/ERP/Jira reconciliation. */
@Controller()
export class AutomationSuiteController {
  constructor(private readonly svc: AutomationSuiteService) {}

  @Get('settings/automation-suite')
  @Header('Cache-Control', 'no-store')
  async settings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings(auth);
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Put('settings/automation-suite')
  async saveSettings(
    @Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.saveSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Get('settings/automation-suite/readiness')
  @Header('Cache-Control', 'no-store')
  readiness(@Auth() auth: AuthContext) {
    return this.svc.readiness(auth);
  }

  @Post('settings/automation-suite/activate-all')
  @HttpCode(200)
  activateAll(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.activateAll(auth, body);
  }

  @Post('automation-suite/runs')
  @HttpCode(200)
  @ExternalCall()
  run(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.runNow(auth, body);
  }

  @Get('automation-suite/alerts')
  @Header('Cache-Control', 'no-store')
  alerts(@Query('status') status?: string) {
    return this.svc.listAlerts(status);
  }

  @Post('automation-suite/gate-watches')
  @HttpCode(200)
  gateWatch(@Body() body: unknown) {
    return this.svc.saveGateWatch(body);
  }

  /** The one-tap link target from Teams/Slack/mobile: signed token + signed-in approver. */
  @Post('automation-suite/alert-decisions')
  @HttpCode(200)
  approve(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.approve(auth, body);
  }

  @Get('automation-suite/compliance-packs')
  @Header('Cache-Control', 'no-store')
  packs() {
    return this.svc.listPacks();
  }

  @Get('automation-suite/compliance-packs/:id/pdf')
  async packPdf(@Param('id') id: string, @Res() res: Response) {
    const r = await this.svc.packPdf(id);
    downloadHeaders(res, { name: `compliance-pack-${id}.pdf`, contentType: 'application/pdf' });
    res.setHeader('X-Pack-Sha256', r.sha256);
    res.send(r.pdf);
  }

  @Get('automation-suite/reconciliation-runs')
  @Header('Cache-Control', 'no-store')
  runs() {
    return this.svc.listRuns();
  }
}
