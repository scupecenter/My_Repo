import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { TaskBlockLinksService } from './task-block-links.service';

/** LNK-S4 opt-in rules (tag `settings`, 0.15.4099, migration 4099). The session guard is global; the database checks the rights. */
@Controller()
export class TaskBlockLinksController {
  constructor(private readonly svc: TaskBlockLinksService) {}

  @Get('settings/task-block-links')
  get() {
    return this.svc.get();
  }

  @Post('settings/task-block-links')
  @HttpCode(200)
  create(@Body() body: unknown) {
    return this.svc.create(body);
  }

  @Put('settings/task-block-links/:id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.update(id, body);
  }
}
