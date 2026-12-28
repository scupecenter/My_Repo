import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import { AutomationFlowsService } from '../jobs/automation-flows.service';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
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

  /** Gaps 4+5 (999996): meeting actions to tasks + handover chain settings (OFF by default). */
  @Get('chain-settings')
  chainSettings() {
    return this.svc.chainSettings();
  }

  @Put('chain-settings')
  saveChainSettings(@Body() body: unknown) {
    return this.svc.saveChainSettings(body);
  }

  @Post('warranty-dedupe')
  warrantyDedupe(@Body() body: unknown) {
    return this.svc.warrantyDedupe(body);
  }

  @Post('chain-drain')
  chainDrain() {
    return this.svc.chainDrain();
  }

  @Post('chain/:seq/replay')
  chainReplay(@Param('seq') seq: string, @Body() body: unknown) {
    return this.svc.chainReplay(seq, body);
  }

  @Get('chain-status/:kind/:id')
  chainStatus(@Param('kind') kind: string, @Param('id') id: string) {
    return this.svc.chainStatus(kind, id);
  }

  @Get('governance-preview')
  governancePreview() {
    return this.svc.governancePreview();
  }

  /** 4298: the ordered event bus — health, blocked count and dead letters. */
  @Get('event-bus')
  eventBus() {
    return this.svc.eventBus();
  }

  /** 4298: replay one dead letter by seq (reason, audited, idempotent). */
  @Post('event-bus/:seq/replay')
  replayEvent(@Param('seq') seq: string, @Body() body: unknown) {
    return this.svc.replayEvent(seq, body);
  }

  @Get(':id/preview')
  preview(@Param('id') id: string) {
    return this.svc.preview(id);
  }
}

/** GET /register-records/{record_id}/automations (99982): the Automations tab of a record. The caller must read the record; the service and the database both decide. */
@Controller('register-records')
export class RegisterRecordAutomationsController {
  constructor(private readonly svc: AutomationFlowsService) {}

  @Get(':recordId/automations')
  forRecord(@Auth() auth: AuthContext, @Param('recordId') recordId: string) {
    return this.svc.forRecord(auth, recordId);
  }
}
