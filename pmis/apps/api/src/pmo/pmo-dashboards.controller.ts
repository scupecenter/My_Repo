import { Body, Controller, Get, Headers, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { PmoDashboardsService } from './pmo-dashboards.service';

/**
 * PMO dashboard additions (C1-8, migrations 10285-10286). Static routes are registered before ':key' so they are
 * never swallowed by it.
 */
@Controller('pmo/dashboards')
export class PmoDashboardsController {
  constructor(private readonly boards: PmoDashboardsService) {}

  @Get('hubs')
  hubs() {
    return this.boards.hubs();
  }

  @Get('hubs/settings')
  hubSettings() {
    return this.boards.hubSettings();
  }

  @Put('hubs/settings')
  async setHubSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.boards.setHubSettings(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Get('templates')
  templates() {
    return this.boards.templates();
  }

  @Put('templates')
  async setTemplates(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.boards.setTemplates(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Get('templates/:key/preview')
  preview(@Param('key') key: string) {
    return this.boards.preview(key);
  }

  @Get()
  list() {
    return this.boards.list();
  }

  @Post('from-template')
  createFromTemplate(@Body() body: unknown) {
    return this.boards.createFromTemplate(body);
  }

  @Get('mine')
  mine() {
    return this.boards.mine();
  }

  @Get('defaults')
  defaults() {
    return this.boards.defaults();
  }

  @Put('defaults')
  async setDefaults(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.boards.setDefaults(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Get('cross-filter')
  crossFilter() {
    return this.boards.crossFilter();
  }

  @Put('cross-filter')
  async setCrossFilter(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.boards.setCrossFilter(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Get('prefs')
  prefs() {
    return this.boards.prefs();
  }

  @Put('prefs')
  savePrefs(@Body() body: unknown) {
    return this.boards.savePrefs(body);
  }

  @Get(':key')
  read(@Param('key') key: string, @Query() q: Record<string, unknown>) {
    const filter: Record<string, unknown> = {};
    for (const k of ['project', 'program', 'portfolio', 'from', 'to']) if (typeof q[k] === 'string') filter[k] = q[k];
    return this.boards.read(key, filter);
  }
}
