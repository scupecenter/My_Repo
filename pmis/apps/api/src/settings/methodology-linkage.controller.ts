import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { downloadHeaders } from '../documents/naming';
import { MethodologyLinkageService } from '../methodology-linkage/methodology-linkage.service';

/** Methodology linkage/automation doors (202612302015): ceremonies over
 * Connect meetings, human-confirmed outputs, PAC/DLP/FAC handover batches
 * with custody transfers, linkage settings, the notification scan and the
 * live methodology-aware report with CSV export. */
@Controller()
export class MethodologyLinkageController {
  constructor(private readonly svc: MethodologyLinkageService) {}

  @Get('settings/methodology-linkage')
  async settings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  // Intentional settings-door pattern (duplication ruling, clone 5, kept):
  // every settings PUT takes If-Match + body, delegates to its own service
  // and answers with the new version as ETag. The doors stay separate so
  // each settings document keeps its own route, service and audit trail.
  @Put('settings/methodology-linkage')
  async saveSettings(@Auth() auth: AuthContext,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('projects/:id/methodology/linkage')
  linkage(@Param('id') id: string) { return this.svc.projectLinkage(id); }

  @Post('projects/:id/methodology/ceremonies')
  linkCeremony(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.linkCeremony(auth, id, body);
  }

  @Post('projects/:id/methodology/ceremonies/:linkId/outputs')
  proposeOutput(@Auth() auth: AuthContext, @Param('id') id: string,
    @Param('linkId') linkId: string, @Body() body: unknown) {
    return this.svc.proposeOutput(auth, id, linkId, body);
  }

  @Post('projects/:id/methodology/outputs/:outputId/confirm')
  @HttpCode(200)
  confirmOutput(@Auth() auth: AuthContext, @Param('id') id: string,
    @Param('outputId') outputId: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.confirmOutput(auth, id, outputId, ifMatch, body);
  }

  @Post('projects/:id/methodology/outputs/:outputId/convert')
  @HttpCode(200)
  convertOutput(@Auth() auth: AuthContext, @Param('id') id: string,
    @Param('outputId') outputId: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.convertOutput(auth, id, outputId, ifMatch, body);
  }

  @Post('projects/:id/methodology/handover-batches')
  createBatch(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.createBatch(auth, id, body);
  }

  @Put('projects/:id/methodology/handover-batches/:batchId')
  saveBatch(@Auth() auth: AuthContext, @Param('id') id: string,
    @Param('batchId') batchId: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.saveBatch(auth, id, batchId, ifMatch, body);
  }

  @Post('projects/:id/methodology/handover-batches/:batchId/custody')
  createCustody(@Auth() auth: AuthContext, @Param('id') id: string,
    @Param('batchId') batchId: string, @Body() body: unknown) {
    return this.svc.createCustody(auth, id, batchId, body);
  }

  @Post('projects/:id/methodology/custody/:custodyId/accept')
  @HttpCode(200)
  acceptCustody(@Auth() auth: AuthContext, @Param('id') id: string,
    @Param('custodyId') custodyId: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.acceptCustody(auth, id, custodyId, ifMatch, body);
  }

  @Get('methodology/linkage-report')
  async report(@Query('project_id') projectId: string | undefined,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.report(projectId || undefined);
    if (format === 'csv') {
      downloadHeaders(res, { name: 'methodology-linkage-report.csv',
        contentType: 'text/csv; charset=utf-8' });
      return this.svc.reportCsv(r);
    }
    return r;
  }

  @Post('methodology/linkage-scan')
  @HttpCode(200)
  scan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.scan(auth, body);
  }
}
