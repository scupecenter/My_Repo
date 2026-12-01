import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { CompanyMergeService } from './company-merge.service';

/** Extra item 6, companies part (migration 1084): preview and run the merge of a duplicate company into the one that stays (Settings > Data). */
@Controller()
export class CompanyMergeController {
  constructor(private readonly svc: CompanyMergeService) {}

  @Get('settings/company-merge/preview')
  preview(@Auth() auth: AuthContext, @Query() q: unknown) {
    return this.svc.preview(auth, q);
  }

  @Post('settings/company-merge')
  @HttpCode(200)
  merge(@Body() body: unknown) {
    return this.svc.merge(body);
  }
}
