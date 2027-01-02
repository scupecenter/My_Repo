import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { KnowledgeBaseService } from '../knowledge-base/knowledge-base.service';

const tag = (res: Response, r: { version: number }) => { res.setHeader('ETag', etagHeader(r.version)); return r; };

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
