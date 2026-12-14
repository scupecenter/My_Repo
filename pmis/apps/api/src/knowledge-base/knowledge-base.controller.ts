import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { KnowledgeBaseService } from './knowledge-base.service';

const tag = (res: Response, r: { version: number }) => { res.setHeader('ETag', etagHeader(r.version)); return r; };

/** Knowledge Base, SOP wiki (contract tag `knowledge-base`, migrations 2730 to 2732, N-135). Rights are decided by the database functions. */
@Controller('knowledge-base')
export class KnowledgeBaseController {
  constructor(private readonly svc: KnowledgeBaseService) {}

  @Get('articles')
  list(@Query() query: Record<string, unknown>) {
    return this.svc.list(query);
  }

  @Post('articles')
  @HttpCode(201)
  async create(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return tag(res, await this.svc.create(body));
  }

  @Get('articles/:id')
  async get(@Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    return tag(res, await this.svc.get(id));
  }

  @Put('articles/:id')
  async update(@Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return tag(res, await this.svc.update(id, ifMatch, body));
  }

  @Post('articles/:id/status')
  @HttpCode(200)
  async status(@Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return tag(res, await this.svc.setStatus(id, ifMatch, body));
  }

  @Post('governance/evaluate')
  @HttpCode(200)
  governance(@Body() body: unknown) {
    return this.svc.governance(body);
  }

  @Get('governance/citable')
  citable() {
    return this.svc.citable();
  }

  @Get('governance/deindex')
  deindex() {
    return this.svc.deindex();
  }

  @Put('articles/:id/governance')
  async setGovernance(@Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return tag(res, await this.svc.setGovernance(id, ifMatch, body));
  }

  @Get('articles/:id/revisions')
  revisions(@Param('id') id: string) {
    return this.svc.revisions(id);
  }

  @Post('articles/:id/files')
  @HttpCode(200)
  async attach(@Param('id') id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return tag(res, await this.svc.attach(id, body));
  }

  @Delete('articles/:id/files/:fileId')
  async detach(@Param('id') id: string, @Param('fileId') fileId: string, @Query() query: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    return tag(res, await this.svc.detach(id, fileId, query));
  }
}

/** Settings, Knowledge Base: the switch (default off) and the Help button (migration 2731). */
@Controller('settings')
export class KnowledgeBaseSettingsController {
  constructor(private readonly svc: KnowledgeBaseService) {}

  @Get('knowledge-base')
  async get(@Res({ passthrough: true }) res: Response) {
    return tag(res, await this.svc.settings());
  }

  @Put('knowledge-base')
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return tag(res, await this.svc.putSettings(ifMatch, body));
  }

  @Get('knowledge-governance')
  async getGovernance(@Res({ passthrough: true }) res: Response) {
    return tag(res, await this.svc.governanceSettings());
  }

  @Put('knowledge-governance')
  async putGovernance(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return tag(res, await this.svc.putGovernanceSettings(ifMatch, body));
  }
}
