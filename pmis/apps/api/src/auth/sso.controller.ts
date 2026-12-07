import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { APP_CONFIG, AppConfig } from '../config/config';
import { Inject } from '@nestjs/common';
import { Public } from './decorators';
import { SessionService } from './session.service';
import { SsoSigninService } from './sso-signin.service';

/**
 * Contract `auth` (0.15.906, migration 0906): GET /auth/sso/login starts an SSO sign-in (302 to the configured OIDC
 * issuer), GET /auth/sso/callback finishes it (302 back to the app, session cookie set). Both are public and rate
 * limited per address. Local sign-in is untouched.
 */
@Controller('auth/sso')
export class SsoController {
  constructor(
    private readonly svc: SsoSigninService,
    private readonly sessions: SessionService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Get('login')
  async login(@Req() req: Request, @Res() res: Response, @Query('identifier') identifier?: string, @Query('return_to') returnTo?: string): Promise<void> {
    const r = await this.svc.login(req.ip ?? null, req.header('user-agent'), req.id ?? '', identifier, returnTo);
    const secure = this.config.cookieSecure || (this.config.appBaseUrl ?? '').startsWith('https://');
    res.setHeader('Set-Cookie', `pmis_sso_state=${r.stateHash}; HttpOnly; SameSite=Lax; Path=/api/auth/sso; Max-Age=600${secure ? '; Secure' : ''}`);
    res.redirect(302, r.url);
  }

  @Public()
  @Get('callback')
  async callback(@Req() req: Request, @Res() res: Response, @Query('code') code?: string, @Query('state') state?: string): Promise<void> {
    const cookie = /(?:^|;\s*)pmis_sso_state=([0-9a-f]{64})(?:;|$)/.exec(req.header('cookie') ?? '')?.[1];
    const secure = this.config.cookieSecure || (this.config.appBaseUrl ?? '').startsWith('https://');
    res.setHeader('Set-Cookie', `pmis_sso_state=; HttpOnly; SameSite=Lax; Path=/api/auth/sso; Max-Age=0${secure ? '; Secure' : ''}`);
    const r = await this.svc.callback(code, state, cookie, req.ip ?? null, req.header('user-agent'), req.id ?? '');
    this.sessions.setCookie(res, r.token);
    const base = (this.config.appBaseUrl ?? '').replace(/\/+$/, '');
    res.redirect(302, `${base}${r.returnTo}`);
  }
}
