import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { JobRegistryService } from './job-registry.service';

type Json = Record<string, unknown>;

/** FR-8 (migration 1097): the scheduler registry (the named ticks of the one scheduler loop) and the settings registry (read only). */
@Controller('settings')
export class JobRegistryController {
  constructor(private readonly svc: JobRegistryService) {}

  @Get('job-registry')
  async list(@Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.svc.list();
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('job-registry')
  async save(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.svc.save(ifMatch, body);
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('job-engine')
  async setEngine(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    const r = await this.svc.setEngine(ifMatch, body);
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('registry')
  async settingsRegistry(@Auth() auth: AuthContext): Promise<Json> {
    return this.svc.settingsRegistry(auth);
  }
}
