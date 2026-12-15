import { Body, Controller, Get, Headers, Param, Post, Put } from '@nestjs/common';
import { AutomationFlowsService } from '../jobs/automation-flows.service';

/** The I-1 automation rules (contract tag `settings`, 0.15.4297, migration 4297): trigger + conditions + actions. The session guard is global; the database checks the rights. */
@Controller('settings/automation-flows')
export class AutomationFlowsController {
  constructor(private readonly svc: AutomationFlowsService) {}

  @Get()
  get() {
    return this.svc.get();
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

  @Get(':id/log')
  log(@Param('id') id: string) {
    return this.svc.log(id);
  }

  @Post()
  create(@Body() body: unknown) {
    return this.svc.create(body);
  }

  @Put(':id')
  update(@Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.update(id, ifMatch, body);
  }
}
