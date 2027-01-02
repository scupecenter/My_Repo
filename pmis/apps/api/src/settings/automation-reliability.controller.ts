import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { AutomationReliabilityService } from '../jobs/automation-reliability.service';

/**
 * OPS-01..OPS-05 (migration 99958): Settings > Alerts > Automation
 * reliability. Echo/ping-pong guard, field-conflict policies + manual
 * review queue, saga/compensation ledger, scoped service identities +
 * ownership transfer, and dry-run before activation. The session guard
 * is global; the database doors check admin.settings/admin.integrations.
 */
@Controller('settings/automation-reliability')
export class AutomationReliabilityController {
  constructor(private readonly svc: AutomationReliabilityService) {}

  @Get()
  get() {
    return this.svc.get();
  }

  @Put('settings')
  setSettings(@Body() body: unknown) {
    return this.svc.setSettings(body);
  }

  @Post('event-guard/checks')
  @HttpCode(200)
  guardCheck(@Body() body: unknown) {
    return this.svc.guardCheck(body);
  }

  @Post('conflict-policies')
  createPolicy(@Body() body: unknown) {
    return this.svc.savePolicy(body);
  }

  @Put('conflict-policies/:id')
  updatePolicy(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.savePolicy(body, id);
  }

  @Delete('conflict-policies/:id')
  deletePolicy(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.deletePolicy(id, body);
  }

  @Post('conflicts')
  @HttpCode(200)
  evaluateConflict(@Body() body: unknown) {
    return this.svc.evaluateConflictHttp(body);
  }

  @Post('conflict-review/:id/decisions')
  @HttpCode(200)
  decideConflict(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.decideConflict(id, body);
  }

  @Post('sagas')
  sagaStart(@Body() body: unknown) {
    return this.svc.sagaStartHttp(body);
  }

  @Post('sagas/:id/step-results')
  @HttpCode(200)
  sagaStepResult(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.sagaStepResult(id, body);
  }

  @Post('sagas/:id/compensation-results')
  @HttpCode(200)
  sagaCompensationResult(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.sagaCompensationResult(id, body);
  }

  @Post('service-identities')
  createIdentity(@Body() body: unknown) {
    return this.svc.saveIdentity(body);
  }

  @Put('service-identities/:id')
  updateIdentity(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.saveIdentity(body, id);
  }

  @Post('service-identities/:code/authorizations')
  @HttpCode(200)
  authorizeIdentity(@Param('code') code: string, @Body() body: unknown) {
    return this.svc.authorizeIdentityHttp(code, body);
  }

  @Put('job-ownership')
  saveJobOwnership(@Body() body: unknown) {
    return this.svc.saveJobOwnership(body);
  }

  @Post('ownership-transfers')
  @HttpCode(200)
  transferOwnership(@Body() body: unknown) {
    return this.svc.transferOwnership(body);
  }

  @Post('dry-runs')
  @HttpCode(200)
  dryRun(@Body() body: unknown) {
    return this.svc.dryRun(body);
  }

  @Get('rules/:id/activation-check')
  activationCheck(@Param('id') id: string) {
    return this.svc.activationCheck(id);
  }
}
