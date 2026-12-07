import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { WikiPageDto, WikiService, WikiSettingsDto } from './wiki.service';

/** Contract 0.15.8042 (Pages, N-096): wiki pages linked to sites. */
@Controller()
export class WikiController {
  constructor(private readonly svc: WikiService) {}

  @Get('settings/wiki-pages')
  async settings(@Res({ passthrough: true }) res: Response): Promise<WikiSettingsDto> {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/wiki-pages')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WikiSettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('wiki-pages')
  list(@Query() q: Record<string, unknown>): Promise<{ items: WikiPageDto[] }> {
    return this.svc.list(q);
  }

  @Post('wiki-pages')
  @HttpCode(201)
  create(@Body() body: unknown): Promise<WikiPageDto> {
    return this.svc.create(body);
  }

  @Get('wiki-pages/:id')
  get(@Param('id') id: string): Promise<WikiPageDto> {
    return this.svc.get(id);
  }

  @Put('wiki-pages/:id')
  update(@Param('id') id: string, @Body() body: unknown): Promise<WikiPageDto> {
    return this.svc.update(id, body);
  }

  @Post('wiki-pages/:id/hide')
  @HttpCode(200)
  hide(@Param('id') id: string): Promise<{ id: string; hidden: boolean }> {
    return this.svc.hide(id);
  }
}
