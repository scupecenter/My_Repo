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

  /** 12734: queue contract counts on the one outbox. */
  @Get('queue-contract')
  queueContract() {
    return this.svc.queueContract();
  }

  /** 12734: replay one dead/suppressed outbox row by id. */
  @Post('queue/:id/replay')
  queueReplay(@Param('id') id: string) {
    return this.svc.queueReplay(id);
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
