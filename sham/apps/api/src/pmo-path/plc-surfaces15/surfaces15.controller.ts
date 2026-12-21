import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { Auth } from '../../auth/decorators';
import type { AuthContext } from '../../auth/auth.types';
import { PlcSurfaces15Service } from './surfaces15.service';

/** Persisted PLC surfaces15 surface (PLC-126..PLC-140): settings, records, operations and trigger tick. */
@Controller()
export class PlcSurfaces15Controller {
  constructor(private readonly svc: PlcSurfaces15Service) {}

  @Get('pmo/plc-surfaces/surface')
  async surface(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.surface(auth, project); }

  @Get('pmo/plc-surfaces/settings')
  async settings(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.getSettings(auth, project); }

  @Put('pmo/plc-surfaces/settings')
  async saveSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveSettings(auth, body); }

  @Post('pmo/plc-surfaces/settings/rollback')
  @HttpCode(200)
  async rollback(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.rollbackSettings(auth, body); }

  @Get('pmo/plc-surfaces/settings/export')
  async exportSettings(@Auth() auth: AuthContext, @Query('project') project?: string) { return this.svc.exportSettings(auth, project); }

  @Get('pmo/plc-surfaces/records')
  async records(@Auth() auth: AuthContext, @Query('item') item: string, @Query('kind') kind?: string, @Query('status') status?: string) {
    return this.svc.listRecords(auth, item, kind, status);
  }

  @Post('pmo/plc-surfaces/records')
  async createRecord(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.createRecord(auth, body); }

  @Post('pmo/plc-surfaces/records/:id/transition')
  @HttpCode(200)
  async transition(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.transition(auth, id, body);
  }

  @Post('pmo/plc-surfaces/tick')
  @HttpCode(200)
  async tick(@Auth() auth: AuthContext) { return this.svc.tick(auth); }

  @Post('pmo/plc-surfaces/run')
  @HttpCode(200)
  async run(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.run(auth, body); }
}
