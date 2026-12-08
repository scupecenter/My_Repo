import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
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

  /** 9448: the merge of a duplicate contractor (same door, same setting). */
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
  contractorMerge(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.contractorMerge(auth, body);
  }
}
