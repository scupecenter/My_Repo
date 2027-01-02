import { Body, Controller, Get, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Auth, Public } from '../auth/decorators';
import type { AuthContext } from '../auth/auth.types';
import { SecurityCompletionService } from '../security-completion/security-completion.service';

/**
 * Security completion doors (99985): the secret registry with per-secret
 * rotation, mail bounce settings and suppression list, build-trigger limits
 * and attempt audit — plus the public signed bounce webhook. Permission is
 * per secret and checked in the database doors; step-up guards every write.
 */
@Controller()
export class SecurityCompletionController {
  constructor(private readonly svc: SecurityCompletionService) {}

  @Get('settings/secrets')
  secrets() {
    return this.svc.secrets();
  }

  @Post('settings/secrets/:key/rotation')
  @HttpCode(200)
  rotate(@Auth() auth: AuthContext, @Param('key') key: string, @Body() body: unknown) {
    return this.svc.rotateSecret(auth, key, body);
  }

  @Get('settings/mail-bounce')
  bounceState() {
    return this.svc.bounceState();
  }

  @Put('settings/mail-bounce')
  saveBounce(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveBounceCfg(auth, body);
  }

  @Post('settings/mail-bounce/suppressions')
  @HttpCode(200)
  setSuppression(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.setSuppression(auth, body);
  }

  @Get('settings/build-guard')
  buildAttempts() {
    return this.svc.buildAttempts();
  }

  @Put('settings/build-guard')
  saveBuildGuard(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.saveBuildGuardCfg(auth, body);
  }

  /** Prove the stored build token is a fine-grained PAT, Actions-only, one repo. */
  @Post('settings/build-guard/verify-token')
  @HttpCode(200)
  verifyBuildToken(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.verifyBuildToken(auth, body);
  }

  /** Provider bounce/complaint webhook. No session: the HMAC signature is the proof. */
  @Public()
  @Post('mail/bounce-webhook')
  @HttpCode(200)
  async bounceWebhook(@Req() req: Request & { rawBody?: Buffer }, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.bounceWebhook(req.headers, req.rawBody);
    res.status(r.http);
    res.setHeader('Cache-Control', 'no-store');
    return r.body;
  }
}
