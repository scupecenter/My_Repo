import { Body, Controller, Get, Headers, Param, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SsoPublicDto, SsoService } from './sso.service';

/**
 * Contract `settings` (0.15.906, migration 0906): GET and PUT /settings/sso, the SSO (OpenID Connect) settings, and
 * GET /settings/sso/public, the public read of only what the sign-in page shows (enabled and the button texts). The
 * public route is cached for 30 seconds and rate limited per address; it carries no version, no audit data and no urls.
 */
@Controller('settings/sso')
export class SsoController {
  constructor(private readonly svc: SsoService) {}

  @Public()
  @Get('public')
  async publicConfig(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<SsoPublicDto> {
    const r = await this.svc.publicConfig(req.ip ?? null);
    res.setHeader('Cache-Control', 'public, max-age=30');
    return r;
  }

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('users/:user_id/link')
  async allowLink(@Auth() auth: AuthContext, @Param('user_id') userId: string, @Body() body: unknown) {
    return this.svc.allowLink(auth, userId, body);
  }
}
