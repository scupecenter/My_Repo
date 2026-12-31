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

  @Get(':id/preview')
  preview(@Param('id') id: string) {
    return this.svc.preview(id);
  }

  /** AUTO-21 (999606): every automation in one list. */
  @Get('core/all-rules')
  allRules() {
    return this.svc.allRules();
  }

  /** LINK-14: unification report (shadow compare, one owner per job). */
  @Get('core/unification')
  unification() {
    return this.svc.unification();
  }

  /** LINK-14: shadow/on/kill switch. */
  @Post('core/unification/switch')
  unificationSwitch(@Body() body: unknown) {
    return this.svc.unificationSwitch(body);
  }

  /** AUTO-21 (999606): the unified run log with skipped_conditions. */
  @Get('core/run-log')
  runLog() {
    return this.svc.runLog();
  }

  /** AUTO-21 (999606): retry one failed/skipped occurrence. */
  @Post('core/run-log/retry')
  retryRun(@Body() body: unknown) {
    return this.svc.retryRun(body);
  }

  /** AUTO-21 (999606): convert a legacy alert rule / recipe to a flow body. */
  @Post('core/convert')
  convertLegacy(@Body() body: unknown) {
    return this.svc.convertLegacy(body);
  }

  /** AUTO-22 (999606): test a rule against one record. */
  @Post(':id/test-with-record')
  testWithRecord(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.testWithRecord(id, body);
  }

  /** AUTO-13 (999606): six chain packs with readiness. */
  @Get('core/chain-packs')
  chainPacks() {
    return this.svc.chainPacks();
  }

  /** AUTO-13 (999606): preview a chain pack on live data; writes nothing. */
  @Post('core/chain-packs/preview')
  chainPackPreview(@Body() body: unknown) {
    return this.svc.chainPackPreview(body);
  }

  /** AUTO-13 (999606): activate a chain pack (reversible). */
  @Post('core/chain-packs/activation')
  chainPackActivate(@Body() body: unknown) {
    return this.svc.chainPackSetActive(body, true);
  }

  /** AUTO-13 (999606): deactivate a chain pack, restoring previous state. */
  @Post('core/chain-packs/deactivation')
  chainPackDeactivate(@Body() body: unknown) {
    return this.svc.chainPackSetActive(body, false);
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
