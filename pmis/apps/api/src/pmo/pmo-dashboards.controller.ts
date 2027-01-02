import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { PmoDashboardsService } from './pmo-dashboards.service';

/**
 * PMO dashboard additions (C1-8, migrations 10285-10286). Static routes are registered before ':key' so they are
 * never swallowed by it.
 */
@Controller('pmo/dashboards')
export class PmoDashboardsController {
  constructor(private readonly boards: PmoDashboardsService) {}

  @Get('hubs')
  hubs(@Auth() auth: AuthContext) {
    return this.boards.hubs(auth);
  }

  @Get('hubs/settings')
  hubSettings(@Auth() auth: AuthContext) {
    return this.boards.hubSettings(auth);
  }

  @Put('hubs/settings')
  async setHubSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.boards.setHubSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Get('templates')
  templates(@Auth() auth: AuthContext) {
    return this.boards.templates(auth);
  }

  @Put('templates')
  async setTemplates(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.boards.setTemplates(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Get('templates/:key/preview')
  preview(@Auth() auth: AuthContext, @Param('key') key: string) {
    return this.boards.preview(auth, key);
  }

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.boards.list(auth);
  }

  @Post('from-template')
  createFromTemplate(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.boards.createFromTemplate(auth, body);
  }

  @Get('mine')
  mine(@Auth() auth: AuthContext) {
    return this.boards.mine(auth);
  }

  @Get('defaults')
  defaults(@Auth() auth: AuthContext) {
    return this.boards.defaults(auth);
  }

  @Put('defaults')
  async setDefaults(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.boards.setDefaults(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Get('cross-filter')
  crossFilter(@Auth() auth: AuthContext) {
    return this.boards.crossFilter(auth);
  }

  @Put('cross-filter')
  async setCrossFilter(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.boards.setCrossFilter(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Get('prefs')
  prefs(@Auth() auth: AuthContext) {
    return this.boards.prefs(auth);
  }

  @Put('prefs')
  savePrefs(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.boards.savePrefs(auth, body);
  }

  @Get(':key')
  read(@Auth() auth: AuthContext, @Param('key') key: string, @Query() q: Record<string, unknown>) {
    const filter: Record<string, unknown> = {};
    for (const k of ['project', 'program', 'portfolio', 'from', 'to']) if (typeof q[k] === 'string') filter[k] = q[k];
    return this.boards.read(auth, key, filter);
  }
}
