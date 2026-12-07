import { Body, Controller, Get, Headers, Param, Patch, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { decodeCursor, encodeCursor, parseLimit } from '../common/cursor';
import { etagHeader } from '../common/etag';
import { StaffRegistryService } from './staff-registry.service';

type Json = Record<string, unknown>;

/**
 * Contract `staff-registry` (0.15.56, migration 0142; directory 0.15.9154, migration 9154): the hover card, the field-visibility settings, the edit of a row, and
 * the employee directory (every signed-in employee, visibility applied). The visibility and directory routes come first,
 * so `visibility` and `directory` are never read as an employee ID.
 */
@Controller('staff-registry')
export class StaffRegistryController {
  constructor(private readonly svc: StaffRegistryService) {}

  private tag(res: Response, v: Json): Json {
    if (typeof v.version === 'number') res.setHeader('ETag', etagHeader(v.version));
    return v;
  }

  @Get('visibility')
  async visibility(@Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.svc.visibility());
  }

  @Put('visibility')
  async setVisibility(
    @Auth() auth: AuthContext,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Json> {
    return this.tag(res, await this.svc.setVisibility(auth, ifMatch, body));
  }

  /** GET /staff-registry/directory (REP2-F2) */
  @Get('directory')
  async directory(@Query() q: Record<string, unknown>): Promise<Json> {
    return this.svc.directory(q);
  }

  @Get(':employee_id')
  async card(@Param('employee_id') employeeId: string, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.svc.card(employeeId));
  }

  @Patch(':employee_id')
  async update(
    @Auth() auth: AuthContext,
    @Param('employee_id') employeeId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Json> {
    return this.tag(res, await this.svc.update(auth, employeeId, ifMatch, body));
  }
}
