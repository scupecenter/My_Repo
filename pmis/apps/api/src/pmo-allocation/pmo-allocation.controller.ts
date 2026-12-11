import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { etagHeader } from '../common/etag';
import { PmoAllocationService, type PmoAllocationSettingsDto } from './pmo-allocation.service';

/** PMO-04: dated resource allocation by hours or percentages, with skills matching, request-and-commit, conflict resolution and simulation. */
@Controller('pmo/allocations')
export class PmoAllocationController {
  constructor(private readonly svc: PmoAllocationService) {}

  @Get()
  list(@Query() q: Record<string, unknown>) {
    return this.svc.list(q);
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

  @Get('/pmo/allocation-simulations')
  listSimulations() {
    return this.svc.listSimulations();
  }

  @Post('/pmo/allocation-simulations')
  @HttpCode(201)
  createSimulation(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveSimulation(auth, null, body);
  }

  @Get('/pmo/allocation-simulations/:id')
  getSimulation(@Param('id') id: string) {
    return this.svc.getSimulation(id);
  }

  @Put('/pmo/allocation-simulations/:id')
  updateSimulation(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.saveSimulation(auth, id, body);
  }

  @Delete('/pmo/allocation-simulations/:id')
  @HttpCode(204)
  async hideSimulation(@Param('id') id: string): Promise<void> {
    await this.svc.hideSimulation(id);
  }

  @Get('skills/:person_id/:skill')
  skills(@Param('person_id') personId: string, @Param('skill') skill: string) {
    return this.svc.skills(personId, skill);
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

/** Contract 0.15.9612 (migration 9612): GET and PUT /settings/pmo-allocation (the PMO type and the allocation defaults). */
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
