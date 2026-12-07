import { Body, Controller, Get, Headers, Param, Post, Put } from '@nestjs/common';
import { AutomationRulesService } from './automation-rules.service';

/** The I-1 automation rules (contract tag `settings`, 0.15.4297, migration 4297): trigger + conditions + actions. The session guard is global; the database checks the rights. */
@Controller('settings/automation-rules')
export class AutomationRulesController {
  constructor(private readonly svc: AutomationRulesService) {}

  @Get()
  get() {
    return this.svc.get();
  }

  @Get(':id/preview')
  preview(@Param('id') id: string) {
    return this.svc.preview(id);
  }

  @Get(':id/log')
  log(@Param('id') id: string) {
    return this.svc.log(id);
  }

  @Post()
  create(@Body() body: unknown) {
    return this.svc.create(body);
  }

  @Put(':id')
  update(@Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.update(id, ifMatch, body);
  }
}
