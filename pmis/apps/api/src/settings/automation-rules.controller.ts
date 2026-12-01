import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { AutomationRulesService } from './automation-rules.service';

/** Settings > Workflow > Automation rules (FR-10, migration 1170). The session guard is global; the database checks the rights. */
@Controller()
export class AutomationRulesController {
  constructor(private readonly svc: AutomationRulesService) {}

  @Get('settings/automation-builder')
  builder() {
    return this.svc.builder();
  }

  @Put('settings/automation-builder')
  setBuilder(@Body() body: unknown) {
    return this.svc.setBuilder(body);
  }

  @Get('settings/automation-rules')
  get() {
    return this.svc.get();
  }

  @Post('settings/automation-rules')
  @HttpCode(200)
  create(@Body() body: unknown) {
    return this.svc.save(null, body);
  }

  @Put('settings/automation-rules/:id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.save(id, body);
  }

  @Delete('settings/automation-rules/:id')
  remove(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.remove(id, body);
  }

  @Get('settings/automation-rules/:id/log')
  log(@Param('id') id: string) {
    return this.svc.log(id);
  }

  @Post('settings/automation-rules/preview')
  @HttpCode(200)
  preview(@Body() body: unknown) {
    return this.svc.preview(body);
  }
}
