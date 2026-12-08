import { Body, Controller, Get, Headers, HttpCode, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SiteMergeService } from './site-merge.service';

/** Extra item 6 (migration 0823): preview and run the merge of a duplicate site into the site that stays (Settings > Data). */
@Controller()
export class SiteMergeController {
  constructor(private readonly svc: SiteMergeService) {}

  @Get('settings/site-merge/preview')
  preview(@Auth() auth: AuthContext, @Query() q: unknown) {
    return this.svc.preview(auth, q);
  }

  @Get('settings/site-merge/log')
  log() {
    return this.svc.log();
  }

  @Post('settings/site-merge')
  @HttpCode(200)
  merge(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.merge(auth, body);
  }

  /** 8460: the merge of a duplicate contractor (same door, same setting). */
  @Get('settings/contractor-merge/preview')
  contractorPreview(@Query() q: unknown) {
    return this.svc.contractorPreview(q);
  }

  @Get('settings/contractor-merge/log')
  contractorLog() {
    return this.svc.contractorLog();
  }

  @Post('settings/contractor-merge')
  @HttpCode(200)
  contractorMerge(@Body() body: unknown) {
    return this.svc.contractorMerge(body);
  }

  @Get('settings/contractor-merge/access')
  async contractorAccess(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.contractorAccess();
    res.setHeader('ETag', etagHeader((r as { version: number }).version));
    return r;
  }

  @Put('settings/contractor-merge/access')
  async setContractorAccess(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setContractorAccess(ifMatch, body);
    res.setHeader('ETag', etagHeader((r as { version: number }).version));
    return r;
  }
}
