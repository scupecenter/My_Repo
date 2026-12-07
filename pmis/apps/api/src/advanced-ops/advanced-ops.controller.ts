import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { AdvancedOpsService } from './advanced-ops.service';

/** GAP2-06..09 (migration 9120). Settings > Workflow > Advanced operations; every area off by default. */
@Controller()
export class AdvancedOpsController {
  constructor(private readonly svc: AdvancedOpsService) {}

  @Get('settings/advanced-ops')
  async settings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.getSettings(auth)) as { version?: number };
    res.setHeader('ETag', etagHeader(r.version ?? 0));
    return r;
  }

  @Put('settings/advanced-ops')
  async putSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.putSettings(ifMatch, body)) as { version?: number };
    res.setHeader('ETag', etagHeader(r.version ?? 0));
    return r;
  }

  @Post('approval-quorum/policies')
  @HttpCode(200)
  savePolicy(@Body() body: unknown) { return this.svc.savePolicy(body); }

  @Post('approval-quorum/evaluate')
  @HttpCode(200)
  evaluate(@Body() body: unknown) { return this.svc.evaluate(body); }

  @Post('approval-quorum/votes')
  @HttpCode(200)
  vote(@Body() body: unknown) { return this.svc.vote(body); }

  @Post('vendor-sla/rules')
  @HttpCode(200)
  saveRule(@Body() body: unknown) { return this.svc.saveRule(body); }

  @Post('vendor-sla/assess')
  @HttpCode(200)
  assess(@Body() body: unknown) { return this.svc.assess(body); }

  @Post('vendor-sla/scorecards/generate')
  @HttpCode(200)
  generateScorecard(@Body() body: unknown) { return this.svc.generateScorecard(body); }

  @Get('vendor-sla/scorecards')
  scorecards(@Query('party_id') party?: string, @Query('period') period?: string) {
    return this.svc.scorecards(party, period);
  }

  @Post('document-review/compare')
  @HttpCode(200)
  compare(@Body() body: unknown) { return this.svc.compare(body); }

  @Post('document-review/stamps')
  @HttpCode(200)
  stamp(@Body() body: unknown) { return this.svc.stamp(body); }

  @Get('document-review/files/:file_id/stamps')
  stamps(@Param('file_id') fileId: string) { return this.svc.stamps(fileId); }

  @Post('incident-investigations')
  @HttpCode(200)
  saveInvestigation(@Body() body: unknown) { return this.svc.saveInvestigation(body); }

  @Post('incident-investigations/capa')
  @HttpCode(200)
  saveCapa(@Body() body: unknown) { return this.svc.saveCapa(body); }

  @Post('incident-investigations/close')
  @HttpCode(200)
  closeInvestigation(@Body() body: unknown) { return this.svc.closeInvestigation(body); }

  @Get('incident-investigations/indicators')
  indicators(@Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.indicators(from, to);
  }

  @Get('incident-investigations/:incident_entity_id')
  investigation(@Param('incident_entity_id') incidentEntityId: string) {
    return this.svc.investigation(incidentEntityId);
  }
}
