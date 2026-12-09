import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { CommentSettingsService } from './comment-settings.service';

/** R2-11 (contract 0.15.1162): the emoji acknowledgements and the "needs your reply" window of comments, and the caller's own needs-reply list. */
@Controller()
export class CommentSettingsController {
  constructor(private readonly svc: CommentSettingsService) {}

  @Get('settings/comments')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/comments')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('comments/needs-reply')
  needsReply() {
    return this.svc.needsReply();
  }
}
