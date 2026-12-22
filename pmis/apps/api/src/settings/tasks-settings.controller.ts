import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { WorkflowService } from '../workflow/workflow.service';

@Controller()
export class TasksSettingsController {
  constructor(
    private readonly workflow: WorkflowService,
  ) {}

  // N-062 (0.15.833): the switch of replies and field comments (Settings > Notifications > Comment threads).
  @Get('settings/comment-threads')
  async threadSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.workflow.threadSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/comment-threads')
  async setThreadSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.workflow.setThreadSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

}
