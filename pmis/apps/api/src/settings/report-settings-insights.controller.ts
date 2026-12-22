import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ReportSettingsInsightsService } from '../reports/report-settings-insights.service';

/** C1-10 (migration 10301): impact preview (E2), where-used on report settings (E1 applied to Reports) and the header/logo preview. All three are read-only. */
@Controller('settings/reports')
export class ReportSettingsInsightsController {
  constructor(private readonly insights: ReportSettingsInsightsService) {}

  @Get('where-used')
  whereUsed(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.insights.whereUsed(auth, q);
  }

  @Post('impact-preview')
  impactPreview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.insights.impactPreview(auth, body);
  }

  @Post('header-preview')
  headerPreview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.insights.headerPreview(auth, body);
  }
}
