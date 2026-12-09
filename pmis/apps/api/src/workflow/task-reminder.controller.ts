import { Body, Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import { TaskReminderService } from './task-reminder.service';

/** The caller's personal reminder on a task (contract tag `tasks`, 0.15.9581, features review C7). */
@Controller('tasks/:task_id/reminder')
export class TaskReminderController {
  constructor(private readonly svc: TaskReminderService) {}

  @Get()
  get(@Param('task_id') taskId: string) {
    return this.svc.get(taskId);
  }

  @Put()
  set(@Param('task_id') taskId: string, @Body() body: unknown) {
    return this.svc.set(taskId, body);
  }

  @Delete()
  @HttpCode(204)
  async clear(@Param('task_id') taskId: string): Promise<void> {
    await this.svc.clear(taskId);
  }
}
