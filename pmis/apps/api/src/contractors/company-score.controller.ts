import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { CompanyScoreService } from './company-score.service';

/** K5 (migration 0878): the company score, its settings and the manual input. See docs/plans/specs/k5-company-score-engine.md. */
@Controller()
export class CompanyScoreController {
  constructor(private readonly svc: CompanyScoreService) {}

  @Get('reports/company-score')
  ranking(@Auth() auth: AuthContext) {
    return this.svc.ranking(auth);
  }

  @Get('companies/:party_id/score')
  one(@Auth() auth: AuthContext, @Param('party_id') party: string) {
    return this.svc.one(auth, party);
  }

  @Post('reports/company-score/freeze')
  @HttpCode(200)
  freeze(@Body() body: unknown) {
    return this.svc.freeze(body);
  }

  @Get('reports/company-score/history')
  historyOfMonth(@Auth() auth: AuthContext, @Query('period') period: string) {
    return this.svc.historyOfMonth(auth, period);
  }

  @Get('companies/:party_id/score/history')
  history(@Auth() auth: AuthContext, @Param('party_id') party: string, @Query('months') months?: string) {
    return this.svc.history(auth, party, months);
  }

  @Post('companies/:party_id/score/adjustment')
  @HttpCode(200)
  setAdjustment(@Param('party_id') party: string, @Body() body: unknown) {
    return this.svc.setAdjustment(party, body);
  }
}
