import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { Pmo14ReadinessService } from './pmo14-readiness.service';

/** Persisted pmo14 readiness surface (one pmo14 owner, readiness interface): settings, records, operations and trigger tick. */
@Controller()
export class Pmo14ReadinessController {
  constructor(private readonly svc: Pmo14ReadinessService) {}

  @Get('ai/design48/pmo14/surface')
  async surface(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.surface(auth, project); }

  @Get('ai/design48/pmo14/settings')
  async settings(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.getSettings(auth, project); }

  @Put('ai/design48/pmo14/settings')
  async saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveSettings(auth, body); }

  @Post('ai/design48/pmo14/settings/rollback')
  @HttpCode(200)
  async rollback(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.rollbackSettings(auth, body); }

  @Get('ai/design48/pmo14/settings/export')
  async exportSettings(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.exportSettings(auth, project); }

  @Get('ai/design48/pmo14/records')
  async records(@Auth() auth: AuthContext, @Query('item') item: string, @Query('kind') kind?: string, @Query('status') status?: string) {
    return this.svc.listRecords(auth, item, kind, status);
  }

  @Post('ai/design48/pmo14/records')
  async createRecord(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.createRecord(auth, body); }

  @Post('ai/design48/pmo14/records/:id/transition')
  @HttpCode(200)
  async transition(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.transition(auth, id, body);
  }

  @Post('ai/design48/pmo14/tick')
  @HttpCode(200)
  async tick(@Auth() auth: AuthContext) { return this.svc.tick(auth); }

  @Post('ai/design48/pmo14/run')
  @HttpCode(200)
  async run(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.run(auth, body); }
}
