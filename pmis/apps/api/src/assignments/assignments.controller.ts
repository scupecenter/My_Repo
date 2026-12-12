import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import type { AssignmentDto } from '../users/users.repo';
import { AssignmentsService, BulkResultDto } from './assignments.service';

@Controller()
export class AssignmentsController {
  constructor(private readonly assignments: AssignmentsService) {}

  @Get('users/:id/assignments')
  forUser(@Auth() auth: AuthContext, @Param('id') id: string, @Query() query: Record<string, unknown>): Promise<{ items: AssignmentDto[] }> {
    return this.assignments.listForUser(auth, id, query);
  }

  @Get('assignments/unknown-modules')
  unknownModules(@Auth() auth: AuthContext) {
    return this.assignments.unknownModules(auth);
  }

  @Get('assignments')
  list(@Auth() auth: AuthContext, @Query() query: Record<string, unknown>) {
    return this.assignments.list(auth, query);
  }

  @Post('assignments/bulk-assign')
  @HttpCode(200)
  async bulkAssign(@Auth() auth: AuthContext, @Headers('idempotency-key') key: string | undefined, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<BulkResultDto> {
    const r = await this.assignments.bulkAssign(auth, key, body, req.id);
    if (r.failed.length > 0) res.status(207); // ISO-DEEP-F-NEG-06: partial failure is not a plain 200
    return r;
  }

  @Post('assignments/bulk-update')
  @HttpCode(200)
  async bulkUpdate(@Auth() auth: AuthContext, @Headers('idempotency-key') key: string | undefined, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<BulkResultDto> {
    const r = await this.assignments.bulkUpdate(auth, key, body, req.id);
    if (r.failed.length > 0) res.status(207);
    return r;
  }

  @Post('assignments/bulk-end')
  @HttpCode(200)
  async bulkEnd(@Auth() auth: AuthContext, @Headers('idempotency-key') key: string | undefined, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<BulkResultDto> {
    const r = await this.assignments.bulkEnd(auth, key, body, req.id);
    if (r.failed.length > 0) res.status(207);
    return r;
  }

  @Post('assignments/copy')
  @HttpCode(200)
  copy(@Auth() auth: AuthContext, @Headers('idempotency-key') key: string | undefined, @Body() body: unknown, @Req() req: Request): Promise<BulkResultDto> {
    return this.assignments.copy(auth, key, body, req.id);
  }
}
