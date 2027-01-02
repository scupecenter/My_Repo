import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { IntegrationAuditorService } from '../integrations/auditor/integration-auditor.service';

/**
 * INT-EXEC-AUDITOR: Settings > Integration > Execution auditor.
 * admin.integrations (or admin.settings) view/edit, a reason on every
 * change, audited in the database doors (migration 202701021300).
 */
@Controller('settings/integrations/auditor')
export class IntegrationAuditorController {
  constructor(private readonly svc: IntegrationAuditorService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  overview(@Auth() auth: AuthContext, @Query() query: Record<string, string>) {
    return this.svc.overview(auth, query);
  }

  @Put('settings')
  saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveSettings(auth, body);
  }

  @Post('findings/:id/actions')
  @HttpCode(200)
  findingAction(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.findingAction(auth, id, body);
  }

  @Post('ai/explain')
  @HttpCode(200)
  aiExplain(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.aiExplain(auth, body);
  }

  @Post('runs')
  @HttpCode(200)
  run(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.runNow(auth, body);
  }
}
