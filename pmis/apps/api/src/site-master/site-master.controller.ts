import { Body, Controller, Get, HttpCode, Param, Patch, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { AllowIncomplete, Auth } from '../auth/decorators';
import { SiteMasterService } from './site-master.service';

/** Site Master menus and the menus of each Master column (contract tag `sites`, 0.15.21, F15). */
@Controller(['site-master', 'site360'])
export class SiteMasterController {
  constructor(private readonly svc: SiteMasterService) {}

  @Get('sections')
  sections() {
    return this.svc.sections();
  }

  // AllowIncomplete so a person with no active assignment reaches the service zero state below instead of
  // the pending_assignment refusal; the service still refuses a must-change-password account and returns
  // zero rows/counts for no assignment, firing no rows query.
  @Get(':menu/rows')
  @AllowIncomplete()
  rows(@Auth() auth: AuthContext, @Param('menu') menu: string, @Query() q: Record<string, unknown>) {
    return this.svc.rows(auth, menu, q);
  }

  @Get('sites/:siteId/sources')
  sources(@Auth() auth: AuthContext, @Param('siteId') siteId: string, @Query() q: Record<string, unknown>) {
    return this.svc.sources(auth, siteId, q);
  }

  @Patch('columns/:ord/sections')
  @HttpCode(200)
  setSections(@Auth() auth: AuthContext, @Param('ord') ord: string, @Body() body: unknown) {
    return this.svc.setSections(auth, ord, body);
  }
}
