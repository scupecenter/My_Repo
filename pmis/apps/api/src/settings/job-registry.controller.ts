import { Body, Controller, Get, Headers, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { JobRegistryService } from '../jobs/job-registry.service';
import { DurableJobsService } from '../jobs/durable-jobs.service';

type Json = Record<string, unknown>;

/** FR-8 (migration 1097): the scheduler registry (the named ticks of the one scheduler loop) and the settings registry (read only). The durable job engine monitor, settings, dead letter and circuits (99981/99982) live here too, under settings. */
@Controller('settings')
export class JobRegistryController {
  constructor(private readonly svc: JobRegistryService, private readonly durable: DurableJobsService) {}

  @Get('job-registry')
  async list(@Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.svc.list();
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('job-registry')
  async save(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.svc.save(auth, ifMatch, body);
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('loop-activation')
  async loopActivation(@Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.svc.loopActivation();
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post('loop-activation/:code/tests')
  async testLoopActivation(@Param('code') code: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.svc.testLoopActivation(code, body);
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('loop-activation/:code')
  async setLoopActivation(@Auth() auth: AuthContext, @Param('code') code: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.svc.setLoopActivation(auth, code, ifMatch, body);
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('registry')
  async settingsRegistry(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.svc.settingsRegistry(auth);
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** GET /settings/registry/completeness: the completeness check — keys found in code but missing from the catalogue (9639, audit P17). */
  @Get('registry/completeness')
  async settingsRegistryCompleteness(@Auth() auth: AuthContext): Promise<Json> {
    return this.svc.settingsRegistryCompleteness(auth);
  }

  /** POST /settings/registry: register one settings key in the catalogue (9639, audit P17). */
  @Post('registry')
  async registerSettingsKey(@Body() body: unknown): Promise<Json> {
    return this.svc.registerSettingsKey(body);
  }

  /** PUT /settings/registry/:key: change the attribution of one registered key (9639, audit P17). */
  @Put('registry/:key')
  async setSettingsRegistryEntry(@Param('key') key: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown): Promise<Json> {
    return this.svc.setSettingsRegistryEntry(key, ifMatch, body);
  }

  /** GET /settings/durable-jobs: the durable job monitor — settings in force, loop state, counts, circuits, dead letter (99996, admin.settings edit in the database door). */
  @Get('durable-jobs')
  async durableJobs(@Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.durable.monitor();
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** PUT /settings/durable-jobs/settings: the full durable job settings (reason, version, audited). */
  @Put('durable-jobs/settings')
  async saveDurableJobSettings(@Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.durable.saveSettings(body);
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  /** POST /settings/durable-jobs/dead/:id/requeue: requeue one dead-letter job with a reason, audited. */
  @Post('durable-jobs/dead/:id/requeue')
  async requeueDurableDead(@Param('id') id: string, @Body() body: unknown): Promise<Json> {
    return this.durable.requeueDeadFromScreen(id, body);
  }

  /** POST /settings/durable-jobs/circuits/reset: close and zero one circuit with a reason, audited. */
  @Post('durable-jobs/circuits/reset')
  async resetDurableCircuit(@Body() body: unknown): Promise<Json> {
    return this.durable.resetCircuit(body);
  }
}
