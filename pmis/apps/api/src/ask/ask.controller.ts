import { Body, Controller, Get, Headers, HttpCode, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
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
  features(@Auth() auth: AuthContext) {
    return this.svc.features(auth);
  }

  @Post('ask')
  @HttpCode(200)
  ask(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.ask(auth, body);
  }

  @Get('settings/ask-features')
  async state(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.state(auth));
  }

  @Put('settings/ask-features')
  async save(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.tag(res, await this.svc.save(auth, parseIfMatch(ifMatch), body));
  }
}
