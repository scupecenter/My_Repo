import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { ScenarioService } from './scenario.service';

/** Applicability of a site's tasks, scope exceptions and the gate history (contract tag `sites`, 0.12.0, owner answers Q3, Q9, Q15). */
@Controller('sites/:id')
export class SiteApplicabilityController {
  constructor(private readonly scenario: ScenarioService) {}

  @Get('applicability')
  get(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.scenario.get(auth, id);
  }

  @Post('applicability/apply')
  @HttpCode(200)
  apply(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.scenario.apply(auth, id, body);
  }

  @Post('scope-exceptions')
  @HttpCode(201)
  addException(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.scenario.addException(auth, id, body);
  }

  @Post('scope-exceptions/:exceptionId/revoke')
  @HttpCode(200)
  revoke(@Auth() auth: AuthContext, @Param('id') id: string, @Param('exceptionId') ex: string, @Body() body: unknown) {
    return this.scenario.revokeException(auth, id, ex, body);
  }

  @Get('sla-e2e')
  e2e(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.scenario.siteE2e(auth, id);
  }

  @Get('gate-events')
  gateEvents(@Auth() auth: AuthContext, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.scenario.gateEvents(auth, id, q);
  }
}
