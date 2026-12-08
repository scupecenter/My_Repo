import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { IdempotencyService } from '../common/idempotency.service';
import { TaskChecklistService } from './task-checklist.service';

/** The checklist of a task (contract tag `tasks`, 0.15.887): items and a tick on each. */
@Controller('tasks/:task_id/checklist')
export class TaskChecklistController {
  constructor(private readonly svc: TaskChecklistService, private readonly idem: IdempotencyService) {}

  @Get()
  list(@Param('task_id') taskId: string) {
    return this.svc.list(taskId);
  }

  @Post()
  @HttpCode(201)
  add(@Auth() auth: AuthContext, @Param('task_id') taskId: string, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined) {
    // 1406 (idempotency audit): a queued checklist item replayed after a lost answer is added once.
    return this.idem.run(auth.user.id, `addChecklistItem:${taskId}`, key, body ?? null, () => this.svc.add(taskId, body));
  }

  @Patch(':item_id')
  set(@Param('task_id') taskId: string, @Param('item_id') itemId: string, @Body() body: unknown) {
    return this.svc.set(taskId, itemId, body);
  }

  @Delete(':item_id')
  @HttpCode(204)
  async remove(@Param('task_id') taskId: string, @Param('item_id') itemId: string): Promise<void> {
    await this.svc.remove(taskId, itemId);
  }
}
