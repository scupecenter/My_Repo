import { Body, Controller, Get, Headers, HttpCode, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import type { Query as Q } from '../common/query';
import { ApprovalEngineService, ApprovalEngineState } from './approval-engine.service';

/** Contract `approvals` (0.15.10920, migration 10920): engine switch, stages, decision record, one inbox, escalation tick. */
@Controller('approval-engine')
export class ApprovalEngineController {
  constructor(private readonly svc: ApprovalEngineService) {}

  @Get()
  async state(@Res({ passthrough: true }) res: Response): Promise<ApprovalEngineState> {
    const r = await this.svc.getState();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ApprovalEngineState> {
    const r = await this.svc.setState(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('decisions')
  decisions(@Query() q: Q) {
    return this.svc.decisions(q);
  }

  @Get('inbox')
  inbox(@Query() q: Q) {
    return this.svc.inbox(q);
  }

  @Post('escalation-tick')
  @HttpCode(200)
  escalationTick(@Auth() auth: AuthContext) {
    return this.svc.escalationTick(auth);
  }
}
