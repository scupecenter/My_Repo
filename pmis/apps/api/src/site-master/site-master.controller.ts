import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { SiteMasterService } from './site-master.service';

/** Site Master menus and the menus of each Master column (contract tag `sites`, 0.15.21, F15). */
@Controller(['site-master', 'site360'])
export class SiteMasterController {
  constructor(private readonly svc: SiteMasterService) {}

  @Get('sections')
  sections() {
    return this.svc.sections();
  }

  /** F18.7 (migration 9529): "changed since my last visit" on the Site Master grid. */
  @Get('visits')
  visitGet(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    void auth;
    return this.svc.visitGet(q);
  }

  @Post('visits')
  @HttpCode(200)
  visitMark(@Auth() auth: AuthContext, @Body() body: unknown) {
    void auth;
    return this.svc.visitMark(body);
  }

  @Get('changes-since')
  changesSince(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    void auth;
    return this.svc.changesSince(q);
  }

  @Get(':menu/rows')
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
