import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { AutomationRecipesService } from './automation-recipes.service';

/** I-1 automation recipes (tag `settings`, 0.15.4240, migration 4240): the trigger -> action builder. The session guard is global; the database checks the rights. */
@Controller()
export class AutomationRecipesController {
  constructor(private readonly svc: AutomationRecipesService) {}

  @Get('settings/automation-recipes')
  get() {
    return this.svc.get();
  }

  @Post('settings/automation-recipes')
  @HttpCode(200)
  create(@Body() body: unknown) {
    return this.svc.save(null, body);
  }

  @Put('settings/automation-recipes/:id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.save(id, body);
  }

  @Post('settings/automation-recipes/:id/preview')
  @HttpCode(200)
  preview(@Param('id') id: string) {
    return this.svc.preview(id);
  }

  @Get('settings/automation-recipes/:id/runs')
  runs(@Param('id') id: string) {
    return this.svc.runs(id);
  }

  @Get('settings/automation-runs')
  allRuns(@Query('recipe') recipe: string | undefined) {
    return this.svc.runs(recipe ?? null);
  }
}
