import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { Auth } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { Design48FoundationService } from './foundation.service';

/** Persisted foundation surface: settings, records, operations and trigger tick. */
@Controller()
export class Design48FoundationController {
  constructor(private readonly svc: Design48FoundationService) {}

  @Get('ai/design48/foundation/surface')
  async surface(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.surface(auth, project); }

  @Get('ai/design48/foundation/settings')
  async settings(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.getSettings(auth, project); }

  @Put('ai/design48/foundation/settings')
  async saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveSettings(auth, body); }

  @Post('ai/design48/foundation/settings/rollback')
  @HttpCode(200)
  async rollback(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.rollbackSettings(auth, body); }

  @Get('ai/design48/foundation/settings/export')
  async exportSettings(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.exportSettings(auth, project); }

  @Get('ai/design48/foundation/records')
  async records(@Auth() auth: AuthContext, @Query('item') item: string, @Query('kind') kind?: string, @Query('status') status?: string) {
    return this.svc.listRecords(auth, item, kind, status);
  }

  @Post('ai/design48/foundation/records')
  async createRecord(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.createRecord(auth, body); }

  @Post('ai/design48/foundation/records/:id/transition')
  @HttpCode(200)
  async transition(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.transition(auth, id, body);
  }

  @Post('ai/design48/foundation/tick')
  @HttpCode(200)
  async tick(@Auth() auth: AuthContext) { return this.svc.tick(auth); }

  @Post('ai/design48/foundation/run')
  @HttpCode(200)
  async run(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.run(auth, body); }
}
