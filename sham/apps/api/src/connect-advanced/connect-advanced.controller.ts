import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { ConnectAdvancedService } from './connect-advanced.service';

/** 8082 + 8083: the genuinely-new Connect points, completed (Master 8414-8421).
 * Every door refuses while its sub-switch (or the master) is off. */
@Controller('connect/advanced')
export class ConnectAdvancedController {
  constructor(private readonly svc: ConnectAdvancedService) {}

  @Get('features') features() { return this.svc.features(); }
  @Post('messages/:id/report') @HttpCode(201) report(@Param('id') id: string, @Body() body: unknown) { return this.svc.report(id, body); }
  @Get('reports') reports(@Query('status') status?: string) { return this.svc.reports(status); }
  @Post('reports/:id/resolve') @HttpCode(200) resolve(@Param('id') id: string, @Body() body: unknown) { return this.svc.resolve(id, body); }
  @Post('ediscovery/export') @HttpCode(200) ediscovery(@Body() body: unknown) { return this.svc.ediscoveryExport(body); }
  @Post('messages/:id/dlp-scan') @HttpCode(200) dlpScan(@Param('id') id: string) { return this.svc.dlpScan(id); }
  @Post('meetings/:id/artifacts') @HttpCode(201) artifactAdd(@Param('id') id: string, @Body() body: unknown) { return this.svc.artifactAdd(id, body); }
  @Get('meetings/:id/artifacts') artifacts(@Param('id') id: string) { return this.svc.artifacts(id); }
  @Post('meetings/:id/actions') @HttpCode(201) actionAdd(@Param('id') id: string, @Body() body: unknown) { return this.svc.actionAdd(id, body); }
  @Get('meetings/:id/actions') actions(@Param('id') id: string) { return this.svc.actions(id); }
  @Patch('actions/:id') actionUpdate(@Param('id') id: string, @Body() body: unknown) { return this.svc.actionUpdate(id, body); }
  @Post('project-channels/ensure') @HttpCode(200) ensure(@Body() body: unknown) { return this.svc.projectChannelEnsure(body); }
  @Post('threads/:id/context') @HttpCode(201) contextAttach(@Param('id') id: string, @Body() body: unknown) { return this.svc.contextAttach(id, body); }
  @Get('threads/:id/context') contextList(@Param('id') id: string) { return this.svc.contextList(id); }
  @Get('threads/:id/analytics') analytics(@Param('id') id: string, @Query('days') days?: string) { return this.svc.analytics(id, days); }
  @Get('messages/:id/edit-history') editHistory(@Param('id') id: string) { return this.svc.editHistory(id); }
  @Post('e2e/keys') @HttpCode(201) keyRegister(@Body() body: unknown) { return this.svc.e2eKeyRegister(body); }
  @Get('e2e/keys') keys() { return this.svc.e2eKeys(); }
  @Delete('e2e/keys/:id') keyRevoke(@Param('id') id: string) { return this.svc.e2eKeyRevoke(id); }
  @Post('threads/:id/encryption') @HttpCode(200) encryption(@Param('id') id: string, @Body() body: unknown) { return this.svc.encryptionSet(id, body); }
  @Get('threads/:id/boundary') boundary(@Param('id') id: string) { return this.svc.boundary(id); }
  // 8083 completion (8414-8421)
  @Post('threads/:id/report') @HttpCode(201) reportThread(@Param('id') id: string, @Body() body: unknown) { return this.svc.reportThread(id, body); }
  @Post('reports/:id/appeal') @HttpCode(200) appeal(@Param('id') id: string, @Body() body: unknown) { return this.svc.appeal(id, body); }
  @Post('reports/:id/appeal-decide') @HttpCode(200) appealDecide(@Param('id') id: string, @Body() body: unknown) { return this.svc.appealDecide(id, body); }
  @Get('moderation/repeat-offenders') repeatOffenders() { return this.svc.repeatOffenders(); }
  @Post('ediscovery/search') @HttpCode(200) ediscoverySearch(@Body() body: unknown) { return this.svc.ediscoverySearch(body); }
  @Post('meetings/:id/transcript') @HttpCode(201) transcript(@Param('id') id: string, @Body() body: unknown) { return this.svc.transcriptAdd(id, body); }
  @Get('meetings/artifacts/search') artifactSearch(@Query('q') q?: string) { return this.svc.artifactSearch(q); }
  @Post('meetings/artifacts/:id/redact') @HttpCode(200) artifactRedact(@Param('id') id: string, @Body() body: unknown) { return this.svc.artifactRedact(id, body); }
  @Post('meetings/artifacts/retention-sweep') @HttpCode(200) artifactSweep() { return this.svc.artifactSweep(); }
  @Post('meetings/:id/summary') @HttpCode(201) meetingSummary(@Param('id') id: string, @Body() body: unknown) { return this.svc.meetingSummary(id, body); }
  @Post('meetings/:id/actions/extract') @HttpCode(200) actionsExtract(@Param('id') id: string, @Body() body: unknown) { return this.svc.actionsExtract(id, body); }
  @Post('actions/:id/confirm') @HttpCode(200) actionConfirm(@Param('id') id: string, @Body() body: unknown) { return this.svc.actionConfirm(id, body); }
  @Post('actions/:id/reject') @HttpCode(200) actionReject(@Param('id') id: string) { return this.svc.actionReject(id); }
  @Post('project-channels/lifecycle') @HttpCode(200) lifecycle(@Body() body: unknown) { return this.svc.projectChannelLifecycle(body); }
  @Post('context/open') @HttpCode(201) contextOpen(@Body() body: unknown) { return this.svc.contextOpen(body); }
  @Get('context/threads') contextThreads(@Query() q: Record<string, string | undefined>) { return this.svc.contextThreads(q); }
  @Get('analytics/overview') analyticsOverview(@Query('days') days?: string) { return this.svc.analyticsOverview(days); }
  @Post('messages/edit-history/sweep') @HttpCode(200) editHistorySweep() { return this.svc.editHistorySweep(); }
}

@Controller('settings')
export class ConnectAdvancedSettingsController {
  constructor(private readonly svc: ConnectAdvancedService) {}

  @Get('connect-advanced') state() { return this.svc.settingsState(); }
  @Put('connect-advanced') set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.setSettings(auth, ifMatch, body);
  }
}
