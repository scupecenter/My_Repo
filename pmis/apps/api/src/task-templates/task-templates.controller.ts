import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { TaskTemplatesService } from './task-templates.service';

/** Reusable task templates (FT-21, contract 0.15.4261). Everything here is the caller's own. */
@Controller('task-templates')
export class TaskTemplatesController {
  constructor(private readonly svc: TaskTemplatesService) {}

  @Get()
  list(@Query() q: Record<string, unknown>) {
    return this.svc.list(q);
  }

  @Post()
  @HttpCode(201)
  save(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.save(auth, body);
  }

  @Post(':id/apply')
  @HttpCode(200)
  apply(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.apply(auth, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(@Param('id') id: string) {
    return this.svc.archive(id);
  }
}
