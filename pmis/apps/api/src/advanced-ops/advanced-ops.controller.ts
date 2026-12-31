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

  // FEAT-11 energy and fuel control
  @Get('energy')
  energyDashboard() { return this.svc.energyDashboard(); }
  @Post('energy/deliveries') @HttpCode(200)
  energyDelivery(@Body() body: unknown) { return this.svc.energySave('deliveries', body); }
  @Post('energy/bills') @HttpCode(200)
  energyBill(@Body() body: unknown) { return this.svc.energySave('bills', body); }
  @Post('energy/sources') @HttpCode(200)
  energySource(@Body() body: unknown) { return this.svc.energySave('sources', body); }
  @Post('energy/tariffs') @HttpCode(200)
  energyTariff(@Body() body: unknown) { return this.svc.energySave('tariffs', body); }
  @Post('energy/battery-tests') @HttpCode(200)
  energyBattery(@Body() body: unknown) { return this.svc.energySave('battery-tests', body); }
  @Get('energy/summary')
  energySummary(@Query('site') site?: string, @Query('from') from?: string,
    @Query('to') to?: string) { return this.svc.energySummary(site, from, to); }
  @Get('energy/anomalies')
  energyAnomalies() { return this.svc.energyDashboard(); }
  @Post('energy/low-level-forecast') @HttpCode(200)
  energyForecast(@Body() body: unknown) {
    return this.svc.energySave('low-level-forecast', body);
  }
  @Get('energy/esg-period')
  energyEsg(@Query('site') site: string, @Query('from') from: string,
    @Query('to') to: string) { return this.svc.energyEsg(site, from, to); }
}
