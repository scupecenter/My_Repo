import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { OmReadinessService } from './om-readiness.service';

/** Operational Readiness + Hypercare + SLA (999728): internal only. */
@Controller()
export class OmReadinessController {
  constructor(private readonly svc: OmReadinessService) {}

  @Post('om/readiness/assessments')
  @HttpCode(200)
  record(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.record(auth, body);
  }

  @Post('om/readiness/hypercare/exit')
  @HttpCode(200)
  hypercareExit(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.hypercareExit(auth, body);
  }

  @Post('om/sla/measurements')
  @HttpCode(200)
  slaRecord(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.slaRecord(auth, body);
  }

  @Get('om/readiness/indicators')
  indicators(@Auth() auth: AuthContext, @Query() query: unknown) {
    return this.svc.indicators(auth, query);
  }
}
