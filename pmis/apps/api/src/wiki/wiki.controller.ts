import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader, parseIfMatch } from '../common/etag';
import { WikiService, WikiSettingsDto } from './wiki.service';

/** Wiki / knowledge base (FT-08, contract 0.15.4250): nested pages with an owner, a verification stamp and a re-verification expiry.
 * 0.15.8066 adds the search and site filter, the site links and history, the hide, and the Pages settings. */
@Controller('wiki')
export class WikiController {
  constructor(private readonly svc: WikiService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.list(auth, q);
  }

  @Get('stale')
  stale(@Auth() auth: AuthContext) {
    return this.svc.stale(auth);
  }

  @Get(':id')
  async get(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get(auth, id);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post()
  @HttpCode(201)
  async create(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.save(auth, null, body, null);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put(':id')
  async save(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.save(auth, id, body, parseIfMatch(ifMatch));
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post(':id/verify')
  @HttpCode(200)
  async verify(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.verify(auth, id, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post(':id/hide')
  @HttpCode(200)
  hide(@Auth() auth: AuthContext, @Param('id') id: string): Promise<{ id: string; hidden: boolean }> {
    return this.svc.hide(auth, id);
  }
}

/** Settings > Documents > Pages (0.15.8066): everyone signed in reads; a System Admin writes with a reason, a step-up and If-Match (audited). */
@Controller('settings/wiki-pages')
export class WikiSettingsController {
  constructor(private readonly svc: WikiService) {}

  @Get()
  async settings(@Res({ passthrough: true }) res: Response): Promise<WikiSettingsDto> {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<WikiSettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
