import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import type { AssignmentDto } from '../users/users.repo';
import { AssignmentsService, BulkResultDto } from './assignments.service';

@Controller()
export class AssignmentsController {
  constructor(private readonly assignments: AssignmentsService) {}

  /** Partial bulk outcome is never a silent 200: 207 + failed/skipped count headers when anything did not apply. */
  private async bulk(res: Response, run: Promise<BulkResultDto>): Promise<BulkResultDto> {
    const result = await run;
    res.setHeader('X-Bulk-Done', String(result.counts.done));
    res.setHeader('X-Bulk-Skipped', String(result.counts.skipped));
    res.setHeader('X-Bulk-Failed', String(result.counts.failed));
    if (result.partial) res.status(207);
    return result;
  }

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
  bulkAssign(@Auth() auth: AuthContext, @Headers('idempotency-key') key: string | undefined, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<BulkResultDto> {
    return this.bulk(res, this.assignments.bulkAssign(auth, key, body, req.id));
  }

  @Post('assignments/bulk-update')
  @HttpCode(200)
  bulkUpdate(@Auth() auth: AuthContext, @Headers('idempotency-key') key: string | undefined, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<BulkResultDto> {
    return this.bulk(res, this.assignments.bulkUpdate(auth, key, body, req.id));
  }

  @Post('assignments/bulk-end')
  @HttpCode(200)
  bulkEnd(@Auth() auth: AuthContext, @Headers('idempotency-key') key: string | undefined, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<BulkResultDto> {
    return this.bulk(res, this.assignments.bulkEnd(auth, key, body, req.id));
  }

  @Post('assignments/copy')
  @HttpCode(200)
  copy(@Auth() auth: AuthContext, @Headers('idempotency-key') key: string | undefined, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<BulkResultDto> {
    return this.bulk(res, this.assignments.copy(auth, key, body, req.id));
  }
}
