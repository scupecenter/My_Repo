import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader, parseIfMatch } from '../common/etag';
import { DocsService } from './docs.service';

/**
 * Collaborative rich docs (FT-09, contract 0.15.4258): co-edited pages linked to sites, tasks and register records, with
 * inline comments, text converted into task items, shareable links, presence, and PDF export.
 */
@Controller('docs')
export class DocsController {
  constructor(private readonly svc: DocsService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.svc.list(auth);
  }

  @Get(':id')
  async get(@Auth() auth: AuthContext, @Param('id') id: string, @Query('share') share: string | undefined, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get(auth, id, share);
    res.setHeader('ETag', etagHeader(r.page.version));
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

  @Post(':id/comments')
  @HttpCode(201)
  addComment(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.addComment(auth, id, body);
  }

  @Put(':id/comments/:commentId/resolved')
  resolveComment(@Auth() auth: AuthContext, @Param('id') id: string, @Param('commentId') commentId: string, @Body() body: unknown) {
    return this.svc.resolveComment(auth, id, commentId, body);
  }

  @Post(':id/text-to-task')
  @HttpCode(201)
  textToTask(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.textToTask(auth, id, body);
  }

  @Post(':id/share')
  @HttpCode(200)
  share(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.share(auth, id, body);
  }

  @Post(':id/presence')
  @HttpCode(200)
  presencePing(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.presencePing(auth, id);
  }

  @Get(':id/pdf')
  async pdf(@Auth() auth: AuthContext, @Param('id') id: string, @Query('share') share: string | undefined, @Res() res: Response) {
    const { buffer, filename } = await this.svc.exportPdf(auth, id, share);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }
}
