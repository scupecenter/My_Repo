import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { PmoTailService } from '../pmo-tail/pmo-tail.service';

/** PMO/settings tail doors (batch 1D path C): one registered controller for
 *  demand drain, milestones, launch, activation, health, templates, library,
 *  vendor SLA, EVM, register fold, specialist surfaces and My Day PMO boxes. */
@Controller()
export class PmoTailController {
  constructor(private readonly svc: PmoTailService) {}

  @Post('pmo/demands/project-drain') @HttpCode(200)
  drain(@Auth() auth: AuthContext) { return this.svc.demandDrain(auth); }
  @Post('pmo/demands/:id/create-project') @HttpCode(200)
  createNow(@Auth() auth: AuthContext, @Param('id') id: string) { return this.svc.demandCreateNow(auth, id); }
  @Post('pmo/demands/:id/accept') @HttpCode(200)
  accept(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.demandAccept(auth, id, body); }
  @Get('pmo/demands/dedupe-check')
  dedupe(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) { return this.svc.demandDedupe(auth, q); }
  @Get('pmo/demands/intake-capacity')
  capacity(@Query() q: Record<string, unknown>) { return this.svc.demandCapacity(q); }
  @Get('pmo/demands/:id/funding-quorum')
  fundingQuorum(@Param('id') id: string) { return this.svc.demandFundingQuorum(id); }
  @Get('pmo/demands/project-queue')
  queue(@Auth() auth: AuthContext) { return this.svc.demandQueue(auth); }

  @Get('pmo-finance/payment-milestones')
  milestones() { return this.svc.milestones(); }
  @Post('pmo-finance/payment-milestones/:nodeId/:action') @HttpCode(200)
  milestone(@Param('nodeId') id: string, @Param('action') action: string, @Body() body: unknown) {
    return this.svc.milestoneTransition(id, action, body);
  }

  @Get('launch-scenarios')
  launch() { return this.svc.launchScenarios(); }
  @Post('launch-scenarios') @HttpCode(200)
  launchSave(@Body() body: unknown) { return this.svc.launchSave(body); }
  @Get('launch-scenarios/compare')
  launchCompare(@Query() q: Record<string, unknown>) { return this.svc.launchCompare(q); }
  @Post('launch-scenarios/:code/promote') @HttpCode(200)
  launchPromote(@Param('code') code: string, @Body() body: unknown) { return this.svc.launchPromote(code, body); }
  @Post('launch-scenarios/:code/approve') @HttpCode(200)
  launchApprove(@Param('code') code: string, @Body() body: unknown) { return this.svc.launchApprove(code, body); }
  @Get('launch-scenarios/wave-readiness')
  wave(@Query() q: Record<string, unknown>) { return this.svc.waveReadiness(q); }
  @Get('projects/:id/orchestration-readiness')
  readiness(@Param('id') id: string) { return this.svc.orchestrationReadiness(id); }

  @Get('settings/activation-packs')
  packs(@Auth() auth: AuthContext) { return this.svc.activationPacks(auth); }
  @Get('settings/activation-packs/:code/preview')
  preview(@Auth() auth: AuthContext, @Param('code') code: string) { return this.svc.activationPreview(auth, code); }
  @Post('settings/activation-packs/:code/apply') @HttpCode(200)
  apply(@Auth() auth: AuthContext, @Param('code') code: string, @Body() body: unknown) { return this.svc.activationApply(auth, code, body); }
  @Post('settings/activation-packs/runs/:id/undo') @HttpCode(200)
  undo(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) { return this.svc.activationUndo(auth, id, body); }
  @Get('settings/activation-check/:key')
  check(@Auth() auth: AuthContext, @Param('key') key: string) { return this.svc.activationCheck(auth, key); }
  @Get('settings/health-states')
  health(@Auth() auth: AuthContext) { return this.svc.settingsHealth(auth); }
  @Post('settings/health-states/run') @HttpCode(200)
  healthRun(@Auth() auth: AuthContext) { return this.svc.settingsHealthRun(auth); }

  @Get('pmo-wbs/templates')
  templates() { return this.svc.wbsTemplates(); }
  @Post('pmo-wbs/:site/apply-template') @HttpCode(200)
  applyTemplate(@Auth() auth: AuthContext, @Param('site') site: string, @Body() body: unknown) {
    return this.svc.wbsApplyTemplate(auth, site, body);
  }

  @Get('pmo-register-templates/content')
  content(@Query() q: Record<string, unknown>) { return this.svc.contentLibrary(q); }
  @Post('pmo-register-templates/content') @HttpCode(200)
  contentSave(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.contentSave(auth, body); }

  @Get('vendor-sla/rules')
  vendorRules() { return this.svc.vendorSla(); }
  @Post('vendor-sla/rules') @HttpCode(200)
  vendorRuleSave(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.vendorSlaSave(auth, body); }
  @Post('vendor-sla/scorecards/generate') @HttpCode(200)
  scorecard(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.vendorScorecardGenerate(auth, body); }
  @Get('pmo/stage-gates/presets')
  presets() { return this.svc.gatePresets(); }

  @Get('settings/dashboard-evm')
  evm() { return this.svc.dashboardEvm(); }
  @Get('settings/dashboard-evm/:site')
  evmSite(@Param('site') site: string) { return this.svc.dashboardEvmSite(site); }
  @Get('settings/register-fold')
  fold() { return this.svc.registerFold(); }
  @Get('settings/specialist-surfaces')
  specialist() { return this.svc.specialistSurfaces(); }
  @Get('settings/label-gaps')
  labelGaps(@Auth() auth: AuthContext) { return this.svc.labelGaps(auth); }
  @Get('settings/system-values/engines')
  engines(@Auth() auth: AuthContext) { return this.svc.enginePaths(auth); }
  @Post('settings/system-values/signing-key') @HttpCode(200)
  signingKey(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.signingKey(auth, body); }
  @Get('me/day/pmo')
  myDay(@Auth() auth: AuthContext) { return this.svc.myDayPmo(auth); }
}
