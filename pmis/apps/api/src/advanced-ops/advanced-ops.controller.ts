import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { AdvancedOpsService } from './advanced-ops.service';

/** GAP2-06..09 (migration 9120). Settings > Workflow > Advanced operations; every area off by default. */
@Controller()
export class AdvancedOpsController {
  constructor(private readonly svc: AdvancedOpsService) {}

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

  // FEAT-25 environment and calculated emissions
  @Get('esg/dashboard')
  esgDashboard(@Query('period') period?: string) {
    return this.svc.esgDashboard(period);
  }
  @Post('esg/calculate') @HttpCode(200)
  esgCalculate(@Body() body: unknown) { return this.svc.esgCalculate(body); }
  @Post('esg/aspects') @HttpCode(200)
  esgAspect(@Body() body: unknown) { return this.svc.esgSave('aspects', body); }
  @Post('esg/waste-transfers') @HttpCode(200)
  esgTransfer(@Body() body: unknown) {
    return this.svc.esgSave('waste-transfers', body);
  }
  @Post('esg/waste-transfers/:id/close') @HttpCode(200)
  esgCloseTransfer(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.esgCloseTransfer(id, body);
  }
  @Post('esg/factors') @HttpCode(200)
  esgFactor(@Body() body: unknown) { return this.svc.esgSave('factors', body); }
  @Post('esg/readings') @HttpCode(200)
  esgReading(@Body() body: unknown) { return this.svc.esgSave('readings', body); }
}
