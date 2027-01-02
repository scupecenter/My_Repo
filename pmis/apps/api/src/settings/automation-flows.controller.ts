import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { AutomationFlowsService } from '../jobs/automation-flows.service';
import { RulesController } from './rules.controller';

/** The I-1 automation rules (contract tag `settings`, 0.15.4297, migration 4297): trigger + conditions + actions. The session guard is global; the database checks the rights. */
@Controller('settings/automation-flows')
export class AutomationFlowsController extends RulesController<AutomationFlowsService> {
  constructor(svc: AutomationFlowsService) {
    super(svc);
  }

  @Put('orchestration-settings')
  setOrchestration(@Body() body: unknown) {
    return this.svc.setOrchestration(body);
  }

  @Put('governance-settings')
  setGovernance(@Body() body: unknown) {
    return this.svc.setGovernance(body);
  }

  @Get('governance-preview')
  governancePreview() {
    return this.svc.governancePreview();
  }

  @Get(':id/preview')
  preview(@Param('id') id: string) {
    return this.svc.preview(id);
  }
}
