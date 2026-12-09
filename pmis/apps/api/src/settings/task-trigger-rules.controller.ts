import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { TaskTriggerRulesService } from './task-trigger-rules.service';

/** TRG-PROP-3 (migration 4088): a task completed or overdue opens work (a notice or a register draft). The session guard is global; the database checks the rights. */
@Controller()
export class TaskTriggerRulesController {
  constructor(private readonly svc: TaskTriggerRulesService) {}

  @Get('settings/task-trigger-rules')
  get() {
    return this.svc.get();
  }

  @Post('settings/task-trigger-rules')
  @HttpCode(200)
  create(@Body() body: unknown) {
    return this.svc.save(null, body);
  }

  @Put('settings/task-trigger-rules/:id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.save(id, body);
  }

  @Post('settings/task-trigger-rules/:id/preview')
  @HttpCode(200)
  preview(@Param('id') id: string) {
    return this.svc.preview(id);
  }
}
