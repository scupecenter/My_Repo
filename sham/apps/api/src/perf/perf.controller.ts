import { Body, Controller, Get, HttpCode, Post, Put, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { PerfService } from './perf.service';

/** Safe-performance settings surface (PERF-20261213-08/09/10): stored settings, rollback, export and compute-only plans. */
@Controller()
export class PerfController {
  constructor(private readonly svc: PerfService) {}

  @Get('perf/settings')
  async settings(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.getSettings(auth, project); }

  @Put('perf/settings')
  async saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveSettings(auth, body); }

  @Post('perf/settings/rollback')
  @HttpCode(200)
  async rollback(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.rollbackSettings(auth, body); }

  @Get('perf/settings/export')
  async exportSettings(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.exportSettings(auth, project); }

  @Post('perf/plan')
  @HttpCode(200)
  async plan(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.plan(auth, body); }
}
