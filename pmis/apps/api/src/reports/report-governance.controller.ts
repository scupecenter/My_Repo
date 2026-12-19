import { Body, Controller, Get, Post, Put, Query, Headers } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ReportGovernanceService } from './report-governance.service';

/** Report Center intelligence governance (10122, R1-7, #836, #838): risk, benefits, gates, resources snapshots. */
@Controller('reports/governance')
export class ReportGovernanceController {
  constructor(private readonly svc: ReportGovernanceService) {}

  @Get('settings')
  async getSettings() {
    return this.svc.getSettings();
  }

  @Put('settings')
  async setSettings(@Body() body: unknown, @Headers('if-match') ifMatch: string | undefined) {
    return this.svc.setSettings(body, ifMatch);
  }

  @Post('compute')
  async compute(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.compute(auth, body);
  }

  @Get('snapshot')
  async get(@Auth() auth: AuthContext, @Query('scope_key') scopeKey: string, @Query('ref_date') refDate?: string) {
    return this.svc.get(auth, scopeKey, refDate);
  }
}
