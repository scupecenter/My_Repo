import { Body, Controller, Get, Headers, Param, Post, Put } from '@nestjs/common';
import { AutomationsService } from './automations.service';

/** The automation builder (contract tag `settings`, 0.15.8026, migration 8026). The session guard is global; the database checks the rights. */
@Controller()
export class AutomationsController {
  constructor(private readonly svc: AutomationsService) {}

  @Get('settings/automations')
  get() { return this.svc.get(); }

  @Get('settings/automations/:id/preview')
  preview(@Param('id') id: string) { return this.svc.preview(id); }

  @Get('settings/automations/:id/log')
  log(@Param('id') id: string) { return this.svc.log(id); }

  @Post('settings/automations')
  create(@Body() body: unknown) { return this.svc.create(body); }

  @Put('settings/automations/:id')
  update(@Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) { return this.svc.update(id, ifMatch, body); }

  @Get('register-records/:recordId/automations')
  forRecord(@Param('recordId') recordId: string) { return this.svc.forRecord(recordId); }
}
