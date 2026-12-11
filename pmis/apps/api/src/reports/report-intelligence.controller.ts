import { Body, Controller, Get, Param, Post, Put, Query, Headers } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ReportIntelligenceService } from './report-intelligence.service';

/** Report Center intelligence core (10121, R1-6, #837, #828): computed health, EVM, forecasting. */
@Controller('reports/intelligence')
export class ReportIntelligenceController {
  constructor(private readonly svc: ReportIntelligenceService) {}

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

  @Get('portfolio/:id')
  async portfolio(@Auth() auth: AuthContext, @Param('id') id: string, @Query('ref_date') refDate?: string) {
    return this.svc.portfolio(auth, id, refDate);
  }
}
