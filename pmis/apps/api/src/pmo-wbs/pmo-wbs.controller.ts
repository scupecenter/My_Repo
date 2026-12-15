import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { PmoWbsService } from './pmo-wbs.service';

/** PMO-06: the hierarchical WBS with what-if and resource-levelled scheduling. Off until Settings > Screens > Interface switches it on; the database answers 404 while it is off. */
@Controller('pmo-wbs/:site')
export class PmoWbsController {
  constructor(private readonly svc: PmoWbsService) {}

  @Get('wbs')
  tree(@Param('site', new ParseUUIDPipe()) site: string) {
    return this.svc.tree(site);
  }

  @Post('wbs/nodes')
  @HttpCode(201)
  createNode(@Param('site', new ParseUUIDPipe()) site: string, @Body() body: unknown) {
    return this.svc.saveNode(site, null, body);
  }

  @Put('wbs/nodes/:id')
  updateNode(@Param('site', new ParseUUIDPipe()) site: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.svc.saveNode(site, id, body);
  }

  @Delete('wbs/nodes/:id')
  @HttpCode(204)
  async hideNode(@Param('site', new ParseUUIDPipe()) site: string, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.svc.hideNode(id);
  }

  @Post('wbs/dependencies')
  @HttpCode(201)
  saveDependency(@Param('site', new ParseUUIDPipe()) site: string, @Body() body: unknown) {
    return this.svc.saveDependency(site, body);
  }

  @Delete('wbs/dependencies/:id')
  @HttpCode(204)
  async hideDependency(@Param('site', new ParseUUIDPipe()) site: string, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.svc.hideDependency(id);
  }

  @Get('cpm')
  cpm(@Param('site', new ParseUUIDPipe()) site: string, @Query('baseline_version') baselineVersion?: string) {
    return this.svc.cpm(site, baselineVersion);
  }

  @Post('simulate')
  @HttpCode(200)
  simulate(@Auth() auth: AuthContext, @Param('site', new ParseUUIDPipe()) site: string, @Body() body: unknown) {
    return this.svc.simulate(auth, site, body);
  }

  @Post('level')
  @HttpCode(200)
  level(@Auth() auth: AuthContext, @Param('site', new ParseUUIDPipe()) site: string, @Body() body: unknown) {
    return this.svc.level(auth, site, body);
  }

  // PLC-031/034/035/036 previews (compute only; the plan is never written here).
  @Post('plc/task-context-preview')
  @HttpCode(200)
  plcTaskContextPreview(@Auth() auth: AuthContext, @Param('site', new ParseUUIDPipe()) site: string, @Body() body: unknown) {
    return this.svc.plcTaskContextPreview(auth, site, body);
  }

  // Launch readiness and scenario compare/promote preview (10946, compute only).
  @Post('plc/launch-scenario-preview')
  @HttpCode(200)
  launchScenarioPreview(@Auth() auth: AuthContext, @Param('site', new ParseUUIDPipe()) site: string, @Body() body: unknown) {
    return this.svc.launchScenarioPreview(auth, site, body);
  }

  @Post('plc/sequence-preview')
  @HttpCode(200)
  plcSequencePreview(@Auth() auth: AuthContext, @Param('site', new ParseUUIDPipe()) site: string, @Body() body: unknown) {
    return this.svc.plcSequencePreview(auth, site, body);
  }

  // --- WBS structures (9921) ---
  @Get('structures/settings')
  structuresSettings(@Param('site', new ParseUUIDPipe()) _site: string) { void _site; return this.svc.structuresSettings(); }

  @Put('structures/settings')
  saveStructuresSettings(@Param('site', new ParseUUIDPipe()) _site: string, @Body() body: unknown) {
    return this.svc.saveStructuresSettings(body);
  }

  @Get('structures')
  structures(@Param('site', new ParseUUIDPipe()) site: string) { return this.svc.structures(site); }

  @Post('structures/nodes')
  @HttpCode(201)
  saveStructureNode(@Param('site', new ParseUUIDPipe()) site: string, @Body() body: unknown) {
    return this.svc.saveStructureNode(site, body);
  }

  @Get('dictionary')
  dictionary(@Param('site', new ParseUUIDPipe()) site: string) { return this.svc.dictionary(site); }

  @Put('wbs/nodes/:id/structure')
  saveNodeStructure(@Param('site', new ParseUUIDPipe()) site: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.svc.saveNodeStructure(site, id, body);
  }

  @Post('control-accounts')
  @HttpCode(201)
  saveControlAccount(@Param('site', new ParseUUIDPipe()) site: string, @Body() body: unknown) {
    return this.svc.saveControlAccount(site, body);
  }

  @Get('coding/next')
  codingNext(@Param('site', new ParseUUIDPipe()) site: string, @Query('parent_id') parent?: string) {
    return this.svc.codingNext(site, parent);
  }
}
