import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { downloadHeaders } from '../documents/naming';
import { PmoAllocationService, type PmoAllocationSettingsDto, type PmoReprioritizationStateDto } from './pmo-allocation.service';

/** PMO-04: dated resource allocation by hours or percentages, with skills matching, request-and-commit, conflict resolution and simulation. */
@Controller('pmo/allocations')
export class PmoAllocationController {
  constructor(private readonly svc: PmoAllocationService) {}

  @Get()
  list(@Query() q: Record<string, unknown>) {
    return this.svc.list(q);
  }

  @Get('export')
  async exportCsv(@Query() q: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<string> {
    const csv = await this.svc.exportCsv(q);
    downloadHeaders(res, { name: 'pmo-allocations.csv', contentType: 'text/csv; charset=utf-8' });
    return csv;
  }

  @Get('conflicts')
  conflicts(@Query() q: Record<string, unknown>) {
    return this.svc.conflicts(q);
  }

  @Post('simulate')
  @HttpCode(200)
  simulate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.simulate(auth, body);
  }

  @Get('reprioritization')
  reprioritizationState() {
    return this.svc.reprioritizationState();
  }

  @Post('reprioritization-preview')
  @HttpCode(200)
  reprioritizationPreview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.reprioritizationPreview(auth, body);
  }

  @Post('reprioritization-decision')
  @HttpCode(200)
  reprioritizationDecision(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.reprioritizationDecision(auth, body);
  }

  @Post('reallocation-preview')
  @HttpCode(200)
  reallocationPreview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.reallocationPreview(auth, body);
  }

  @Post('initiation-assessment')
  @HttpCode(200)
  initiationAssessment(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.initiationAssessment(auth, (body ?? {}) as Record<string, unknown>);
  }

  @Post('initiation-ai-draft')
  @HttpCode(200)
  initiationAiDraft(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.initiationAiDraft(auth, (body ?? {}) as Record<string, unknown>);
  }

  @Post('roles')
  @HttpCode(200)
  initiationRoles(@Body() body: unknown) {
    return this.svc.initiationRoles((body ?? {}) as Record<string, unknown>);
  }

  @Get('qualification-gaps')
  qualificationGaps(@Query('end_date') endDate?: string) {
    return this.svc.qualificationGaps(endDate);
  }

  @Get('qualification-exemptions')
  listExemptions() {
    return this.svc.listExemptions();
  }

  @Post('qualification-exemptions')
  @HttpCode(201)
  grantExemption(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.grantExemption(auth, body);
  }

  @Post('qualification-exemptions/:id/revoke')
  @HttpCode(200)
  revokeExemption(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.revokeExemption(auth, id, body);
  }

  @Get('qualification-waivers')
  listWaivers() { return this.svc.listWaivers(); }

  @Post('qualification-waivers')
  @HttpCode(201)
  grantWaiver(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.grantWaiver(auth, body);
  }

  @Post('qualification-waivers/:id/revoke')
  @HttpCode(200)
  revokeWaiver(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.revokeWaiver(auth, id, body);
  }

  @Get('skills/:person_id/:skill')
  skills(@Param('person_id') personId: string, @Param('skill') skill: string,
    @Query('end_date') endDate?: string, @Query('start_date') startDate?: string) {
    return this.svc.skills(personId, skill, endDate, startDate);
  }

  @Post()
  @HttpCode(201)
  request(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.request(auth, body);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Post(':id/commit')
  @HttpCode(200)
  commit(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.commit(auth, id, body);
  }

  @Post(':id/release')
  @HttpCode(200)
  release(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.release(auth, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.cancel(auth, id, body);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  resolve(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.resolve(auth, id, body);
  }
}

/** Contract 0.15.9669 (migration 9669): GET and PUT /settings/pmo-allocation (the PMO type and the allocation defaults). */
/** The saved simulations live under their own path: a leading slash on a method path does not make it absolute in NestJS, so the simulations must not hang under @Controller('pmo/allocations') (that served /pmo/allocations/pmo/allocation-simulations). */
@Controller('pmo/allocation-simulations')
export class PmoAllocationSimulationsController {
  constructor(private readonly svc: PmoAllocationService) {}

  @Get()
  listSimulations() {
    return this.svc.listSimulations();
  }

  @Post()
  @HttpCode(201)
  createSimulation(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveSimulation(auth, null, body);
  }

  @Get(':id')
  getSimulation(@Param('id') id: string) {
    return this.svc.getSimulation(id);
  }

  @Put(':id')
  updateSimulation(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.saveSimulation(auth, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async hideSimulation(@Param('id') id: string): Promise<void> {
    await this.svc.hideSimulation(id);
  }
}

@Controller()
export class PmoAllocationSettingsController {
  constructor(private readonly svc: PmoAllocationService) {}

  @Get('settings/pmo-allocation')
  async get(@Res({ passthrough: true }) res: Response): Promise<PmoAllocationSettingsDto> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/pmo-allocation')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<PmoAllocationSettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

/** Workforce planning (migration 11621): demand vs supply by skill/period, gap, succession, scenarios. */
@Controller('pmo/workforce')
export class PmoWorkforceController {
  constructor(private readonly svc: PmoAllocationService) {}

  @Get()
  state() {
    return this.svc.workforceState();
  }

  @Post('plan')
  @HttpCode(200)
  upsertPlan(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.upsertWorkforcePlan(auth, body);
  }

  @Post('plan/:id/delete')
  @HttpCode(200)
  deletePlan(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.deleteWorkforcePlan(auth, id, body);
  }
}

@Controller()
export class PmoWorkforceSettingsController {
  constructor(private readonly svc: PmoAllocationService) {}

  @Get('settings/pmo-workforce')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.workforceState()) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/pmo-workforce')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.setWorkforceSettings(auth, ifMatch, body)) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

/** Dynamic reprioritization settings (migration 11621): stored, off by default, guarded key. */
@Controller()
export class PmoReprioritizationSettingsController {
  constructor(private readonly svc: PmoAllocationService) {}

  @Get('settings/pmo-reprioritization')
  async get(@Res({ passthrough: true }) res: Response): Promise<PmoReprioritizationStateDto> {
    const r = await this.svc.reprioritizationState();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/pmo-reprioritization')
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<PmoReprioritizationStateDto> {
    const r = await this.svc.setReprioritizationSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

/** Saved initiation resource AI drafts (12222): own base path so the
 * contract has no ambiguous pair with /pmo/allocations/{id}/commit. */
@Controller('pmo/initiation-resource-drafts')
export class PmoInitiationResourceDraftsController {
  constructor(private readonly svc: PmoAllocationService) {}

  @Post('initiation-ai-drafts')
  @HttpCode(200)
  initiationDraftCreate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.initiationDraftCreate(auth, (body ?? {}) as Record<string, unknown>);
  }

  @Get('initiation-ai-drafts')
  initiationDraftList(@Query() q: Record<string, unknown>) {
    return this.svc.initiationDraftList(q);
  }

  @Get('initiation-ai-drafts/:id')
  initiationDraftGet(@Param('id') id: string) {
    return this.svc.initiationDraftGet(id);
  }

  @Post('initiation-ai-drafts/:id/transition')
  @HttpCode(200)
  initiationDraftTransition(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.initiationDraftTransition(id, (body ?? {}) as Record<string, unknown>);
  }

}
