import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { AssignmentRulesService } from './assignment-rules.service';

/** Assignment rules (contract tag `settings`, 0.15.1495): the session guard is global; the database checks that the caller is a System Admin. */
@Controller('settings/assignment-rules')
export class AssignmentRulesController {
  constructor(private readonly svc: AssignmentRulesService) {}

  @Get()
  list() {
    return this.svc.list();
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown) {
    return this.svc.create(body);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.update(id, ifMatch, body);
  }

  /** 0.15.827 (migration 2070): the dispatch skills of people (the guarded setting `dispatch.skills`). */
  @Get('skills')
  skills() {
    return this.svc.skills();
  }

  @Put('skills')
  saveSkills(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.svc.saveSkills(ifMatch, body);
  }
}

/** Assign suggestions (contract tag `settings`, 0.15.827): who a level or record should go to next. The caller is eligible or a System Admin; the database judges it. */
@Controller('settings/assignment-rules/suggest')
export class AssignSuggestController {
  constructor(private readonly svc: AssignmentRulesService) {}

  @Get('task/:taskId')
  suggestTask(@Param('taskId') taskId: string, @Query('kind') kind: string | undefined) {
    return this.svc.suggestTask(taskId, kind);
  }

  @Get('record/:recordId')
  suggestRecord(@Param('recordId') recordId: string, @Query('kind') kind: string | undefined) {
    return this.svc.suggestRecord(recordId, kind);
  }
}
