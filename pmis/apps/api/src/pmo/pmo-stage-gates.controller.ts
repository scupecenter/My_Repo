import { Body, Controller, Get, Headers, HttpCode, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PmoStageGatesService } from './pmo-stage-gates.service';

/** PMO-03 (migration 9795). Stage gates with Go/Kill/Hold/Recycle decisions, decision rights that read the live PMO type setting, and the maturity ladder. */
@Controller()
export class PmoStageGatesController {
  constructor(private readonly svc: PmoStageGatesService) {}

  @Get('pmo/stage-gates/settings')
  async settings(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.getSettings(auth)) as { version?: number };
    res.setHeader('ETag', etagHeader(r.version ?? 0));
    return r;
  }

  @Put('pmo/stage-gates/settings/maturity')
  async setMaturity(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.setMaturity(auth, ifMatch, body)) as { version?: number };
    res.setHeader('ETag', etagHeader(r.version ?? 0));
    return r;
  }

  @Post('pmo/stage-gates/definitions')
  @HttpCode(200)
  saveDefinition(@Body() body: unknown) { return this.svc.saveDefinition(body); }

  @Get('pmo/stage-gates/state')
  state(@Auth() auth: AuthContext, @Query('subject_kind') kind: string, @Query('subject_id') id: string) {
    return this.svc.getState(auth, kind, id);
  }

  @Post('pmo/stage-gates/decisions')
  @HttpCode(200)
  saveDecision(@Body() body: unknown) { return this.svc.saveDecision(body); }

  @Get('pmo/stage-gates/decisions')
  decisions(@Auth() auth: AuthContext, @Query('subject_kind') kind: string, @Query('subject_id') id: string) {
    return this.svc.listDecisions(auth, kind, id);
  }

  @Get('pmo/stage-gates/decision-rights')
  decisionRights(@Auth() auth: AuthContext, @Query('gate_key') gate: string,
    @Query('subject_kind') kind: string, @Query('subject_id') id: string,
    @Query('goal_id') goal?: string, @Query('amount') amount?: string,
    @Query('currency') currency?: string) {
    return this.svc.decisionRights(auth, gate, kind, id, goal, amount, currency);
  }

  @Get('pmo/stage-gates/maturity')
  maturity(@Auth() auth: AuthContext, @Query('subject_kind') kind: string, @Query('subject_id') id: string) {
    return this.svc.getMaturity(auth, kind, id);
  }

  @Post('pmo/stage-gates/assurance/assess')
  @HttpCode(200)
  gateAssuranceAssess(@Body() body: unknown) { return this.svc.gateAssuranceAssess(body); }

  // DOM-07 gate evidence per key
  @Get('pmo/stage-gates/evidence')
  gateEvidence(@Auth() auth: AuthContext, @Query('gate_key') gate: string,
               @Query('subject_id') subject: string) {
    return this.svc.gateEvidenceState(auth, gate, subject);
  }

  @Post('pmo/stage-gates/evidence')
  @HttpCode(200)
  saveGateEvidence(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveGateEvidence(auth, body);
  }

  @Post('pmo/stage-gates/maturity/assessments')
  @HttpCode(200)
  assessMaturity(@Body() body: unknown) { return this.svc.assessMaturity(body); }
}
