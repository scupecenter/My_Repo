import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { RecurringTasksService } from './recurring-tasks.service';

/** FT-04 (migration 4265): recurring tasks — one schedule rule per workflow task, reset by the hourly tick. */
@Controller('recurring-tasks')
export class RecurringTasksController {
  constructor(private readonly svc: RecurringTasksService) {}

  /** The caller's rules, soonest run first. */
  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.svc.list();
  }

  /** Creates a rule for a task (needs the sites edit right in the task's region). */
  @Post()
  create(@Req() req: Request, @Body() body: unknown) {
    return this.svc.save(undefined, req.header('if-match'), body);
  }

  /** Saves a rule (schedule, weekdays, next run, on/off). */
  @Put(':id')
  save(@Param('id') id: string, @Req() req: Request, @Body() body: unknown) {
    return this.svc.save(id, req.header('if-match'), body);
  }

  /** Removes a rule (the task itself is untouched). */
  @Delete(':id')
  remove(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.remove(id, body);
  }

  /** Resets the task now (409 while it is still open). */
  @Post(':id/run')
  @HttpCode(200)
  run(@Param('id') id: string) {
    return this.svc.run(id);
  }
}
