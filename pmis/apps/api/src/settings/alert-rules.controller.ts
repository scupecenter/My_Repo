import { Controller, Get, Param } from '@nestjs/common';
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

  @Get(':id/dry-run')
  dryRun(@Param('id') id: string) {
    return this.svc.dryRun(id);
  }
}
