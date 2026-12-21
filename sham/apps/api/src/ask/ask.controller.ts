import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, ExternalCall } from '../auth/decorators';
import { etagHeader, parseIfMatch } from '../common/etag';
import { AskService } from './ask.service';

type Json = Record<string, unknown>;

/** N-140 "Ask" (contract 0.15.3210): the read-only assistant and its guarded settings door, default OFF. */
@Controller()
export class AskController {
  constructor(private readonly svc: AskService) {}

  private tag(res: Response, v: Json): Json {
    if (typeof v.version === 'number') res.setHeader('ETag', etagHeader(v.version));
    return v;
  }

  @Get('ask/features')
  features() {
    return this.svc.features();
  }

  @ExternalCall()
  @Post('ask')
  @HttpCode(200)
  ask(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.ask(auth, body);
  }

  /** PMI/PRINCE2 report context (topic 9): sourced, proposal-only, Ask-gated. */
  @Post('ask/pmi-report-context')
  @HttpCode(200)
  pmiReportContext(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.pmiReportContext(auth, body);
  }

  /** Project-initiation assistant: Draft proposals, review/approve/reject/undo. */
  @Post('ask/initiation-proposal')
  @HttpCode(200)
  initiationProposal(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.initiationProposal(auth, body);
  }

  /** INIT-07 Fully Supporting Ask: draft preview for any suitable surface. */
  @Post('ask/supporting-draft')
  @HttpCode(200)
  supportingDraft(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.supportingDraft(auth, body);
  }

  @ExternalCall()
  @Post('ask/extensions')
  @HttpCode(200)
  extension(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.extension(auth, body);
  }

  @Get('ask/shared/:token')
  shared(@Param('token') token: string) {
    return this.svc.sharedChat(token);
  }

  @Get('settings/ask-features')
  async state(@Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.state());
  }

  @Put('settings/ask-features')
  async save(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.save(parseIfMatch(ifMatch), body));
  }
}
