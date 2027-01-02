import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { AlertRulesService } from './alert-rules.service';
import { RulesController } from './rules.controller';

/** The generic alert rules (contract tag `settings`, 0.15.242, migration 0342): notifications only. The session guard is global; the database checks the rights. */
@Controller('settings/alert-rules')
export class AlertRulesController extends RulesController<AlertRulesService> {
  constructor(svc: AlertRulesService) {
    super(svc);
  }

  @Get('runs')
  runs() {
    return this.svc.runs();
  }

  @Get('link-orphans')
  linkOrphans() {
    return this.svc.linkOrphans();
  }

  @Get(':id/deviation-scope')
  deviationScope(@Param('id') id: string) { return this.svc.deviationScope(id); }

  @Put(':id/deviation-scope')
  saveDeviationScope(@Param('id') id: string, @Body() body: unknown) { return this.svc.saveDeviationScope(id, body); }

  @Post(':id/test-alert')
  @HttpCode(200)
  testAlert(@Param('id') id: string, @Body() body: unknown) { return this.svc.testAlert(id, body); }

  @Delete(':id')
  deleteRule(@Param('id') id: string, @Body() body: unknown) { return this.svc.deleteRule(id, body); }

  @Get(':id/dry-run')
  dryRun(@Param('id') id: string) {
    return this.svc.dryRun(id);
  }
}
