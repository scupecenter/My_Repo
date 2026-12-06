import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { AssignedCommentsService } from './assigned-comments.service';

/** FT-38 (migration 4286): assigned comments — assign/unassign, done/reopen, and the my-assigned list. */
@Controller()
export class AssignedCommentsController {
  constructor(private readonly svc: AssignedCommentsService) {}

  @Put('comments/:id/assignment')
  assign(@Param('id') id: string, @Body() body: unknown) { return this.svc.assign(id, body); }

  @Post('comments/:id/assignment/done')
  @HttpCode(200)
  setDone(@Param('id') id: string, @Body() body: unknown) { return this.svc.setDone(id, body); }

  @Get('assigned-comments')
  @Header('Cache-Control', 'no-store')
  list(@Query() q: Record<string, unknown>) { return this.svc.list(q); }
}

/** The assigned-comment settings (Settings): enabled, notify the assignee, require a due date. */
@Controller('settings/comments/assigned')
export class AssignedCommentsSettingsController {
  constructor(private readonly svc: AssignedCommentsService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.settings();
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }

  @Put()
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.saveSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version as number));
    return r;
  }
}
