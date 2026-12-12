import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ContractLifecycleService } from './contract-lifecycle.service';

/** PMO-12 (migration 9636): the contract lifecycle (draft -> award -> active -> amendments -> renewal -> closure). */
@Controller()
export class ContractLifecycleController {
  constructor(private readonly svc: ContractLifecycleService) {}

  @Get('contract-lifecycle/summary')
  summary(@Auth() auth: AuthContext) {
    return this.svc.summary(auth);
  }

  @Get('contract-lifecycle/expiry')
  expiry(@Auth() auth: AuthContext, @Query('level') level?: string) {
    return this.svc.expiry(auth, level);
  }

  @Get('contract-lifecycle')
  list(
    @Auth() auth: AuthContext,
    @Query('state') state?: string,
    @Query('site_id') siteId?: string,
    @Query('contractor_record_id') contractorRecordId?: string,
    @Query('search') search?: string,
    @Query('expiring') expiring?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.svc.list(auth, {
      state, site_id: siteId, contractor_record_id: contractorRecordId, search,
      expiring: expiring === 'true',
      limit: limit === undefined ? undefined : Number(limit),
      offset: offset === undefined ? undefined : Number(offset),
    });
  }

  @Get('contract-lifecycle/:id')
  get(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.svc.get(auth, id);
  }

  @Post('contract-lifecycle')
  async create(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.create(auth, body)) as { version?: number };
    res.setHeader('ETag', etagHeader(r.version ?? 0));
    return r;
  }

  @Put('contract-lifecycle/:id')
  async update(
    @Auth() auth: AuthContext, @Param('id') id: string,
    @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = (await this.svc.update(auth, id, ifMatch, body)) as { version?: number };
    res.setHeader('ETag', etagHeader(r.version ?? 0));
    return r;
  }

  @HttpCode(200)
  @Post('contract-lifecycle/:id/transition')
  transition(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.transition(auth, id, body);
  }

  @Post('contract-lifecycle/:id/amendments')
  addAmendment(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.addAmendment(auth, id, body);
  }

  @Put('contract-lifecycle/:id/amendments/:amendmentId')
  updateAmendment(@Auth() auth: AuthContext, @Param('id') id: string, @Param('amendmentId') amendmentId: string, @Body() body: unknown) {
    return this.svc.updateAmendment(auth, id, amendmentId, body);
  }

  @HttpCode(200)
  @Post('contract-lifecycle/:id/amendments/:amendmentId/approve')
  approveAmendment(@Auth() auth: AuthContext, @Param('id') id: string, @Param('amendmentId') amendmentId: string) {
    return this.svc.approveAmendment(auth, id, amendmentId);
  }

  @HttpCode(200)
  @Post('contract-lifecycle/:id/amendments/:amendmentId/reject')
  rejectAmendment(@Auth() auth: AuthContext, @Param('id') id: string, @Param('amendmentId') amendmentId: string, @Body() body: unknown) {
    return this.svc.rejectAmendment(auth, id, amendmentId, body);
  }

  @HttpCode(200)
  @Post('contract-lifecycle/:id/amendments/:amendmentId/apply')
  applyAmendment(@Auth() auth: AuthContext, @Param('id') id: string, @Param('amendmentId') amendmentId: string) {
    return this.svc.applyAmendment(auth, id, amendmentId);
  }

  @HttpCode(200)
  @Post('contract-lifecycle/:id/renewal/start')
  startRenewal(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.startRenewal(auth, id, body);
  }

  @HttpCode(200)
  @Post('contract-lifecycle/:id/renewal/complete')
  completeRenewal(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.completeRenewal(auth, id, body);
  }

  // --- Construction pack (9927): delay recovery, claims, EOT, HSE, final account ---
  @Get('construction/settings')
  constructionSettings() { return this.svc.constructionSettings(); }
  @Put('construction/settings')
  saveConstructionSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveConstructionSettings(auth, body); }
  @Get('construction')
  construction() { return this.svc.construction(); }
  @Get('construction/deadlines')
  constructionDeadlines() { return this.svc.constructionDeadlines(); }
  @HttpCode(200)
  @Post('construction/:kind')
  saveConstruction(@Auth() auth: AuthContext, @Param('kind') kind: string, @Body() body: unknown) { return this.svc.saveConstruction(auth, kind, body); }
}
