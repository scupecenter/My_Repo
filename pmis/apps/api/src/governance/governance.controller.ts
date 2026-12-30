import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import type { Query as Q } from '../common/query';
import { GovernanceService } from './governance.service';

/**
 * Governance tailoring (97032 + 99999990): org defaults under
 * /settings/governance/tailoring, scope policies, effective config,
 * simulation, authority evaluation and the unified decisions inbox.
 */
@Controller()
export class GovernanceController {
  constructor(private readonly svc: GovernanceService) {}

  @Get('settings/governance/tailoring')
  async getTailoring(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getPolicy('org');
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/governance/tailoring')
  async putTailoring(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.savePolicy(auth, 'org', undefined, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('governance/scopes/:scopeType/:scopeId/policy')
  async getScopePolicy(@Param('scopeType') scopeType: string, @Param('scopeId') scopeId: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getPolicy(scopeType, scopeId);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('governance/scopes/:scopeType/:scopeId/policy')
  async putScopePolicy(@Auth() auth: AuthContext, @Param('scopeType') scopeType: string, @Param('scopeId') scopeId: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.savePolicy(auth, scopeType, scopeId, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Delete('governance/scopes/:scopeType/:scopeId/policy')
  async resetScopePolicy(@Auth() auth: AuthContext, @Param('scopeType') scopeType: string, @Param('scopeId') scopeId: string, @Body() body: unknown) {
    return this.svc.resetPolicy(auth, scopeType, scopeId, body);
  }

  @Get('projects/:id/governance/effective')
  effective(@Param('id') id: string) {
    return this.svc.effective(id);
  }

  @Post('governance/simulate')
  @HttpCode(200)
  simulate(@Body() body: unknown) {
    return this.svc.simulate(body);
  }

  @Post('governance/evaluate-authority')
  @HttpCode(200)
  evaluateAuthority(@Body() body: unknown) {
    return this.svc.evaluateAuthority(body);
  }

  @Get('governance/decisions/unified')
  decisions(@Query() q: Q) {
    return this.svc.decisions(q);
  }
}
