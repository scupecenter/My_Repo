import { Body, Controller, Delete, Get, Header, Headers, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { parseCookie } from '../auth/session.service';
import { SessionService } from '../auth/session.service';
import { etagHeader } from '../common/etag';
import { APP_CONFIG, AppConfig } from '../config/config';
import { safeRedirectAfter } from './oidc';
import { SAML_STATE_COOKIE, SSO_STATE_COOKIE, SsoService, SsoSettingsDto } from './sso.service';

/**
 * Contract `settings` (migration 9632): GET, PUT and DELETE /settings/sso, the SSO settings, POST /settings/sso/test-connection,
 * and GET /settings/sso/public, the public read of only which carriers are on. Secrets are write-only and never
 * returned. The OIDC carrier is Microsoft Entra ID; the SAML 2.0 carrier works against any IdP.
 */
@Controller('settings/sso')
export class SsoSettingsController {
  constructor(private readonly svc: SsoService) {}

  @Public()
  @Get('public')
  async publicConfig(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<Record<string, unknown>> {
    const r = await this.svc.publicConfig(req.ip ?? null);
    res.setHeader('Cache-Control', 'public, max-age=30');
    return r;
  }

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<SsoSettingsDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<SsoSettingsDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Delete()
  async delete(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Query('reason') reason: string | undefined, @Res({ passthrough: true }) res: Response): Promise<SsoSettingsDto> {
    const r = await this.svc.delete(auth, ifMatch, body && typeof body === 'object' && Object.keys(body as object).length > 0 ? body : { reason });
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Post('test-connection')
  async testConnection(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.testConnection(auth, body);
  }

  /** GET /settings/sso/identity: Settings > Security > Identity, the four panels in one read. */
  @Get('identity')
  async identity(): Promise<Record<string, unknown>> {
    return this.svc.identityState();
  }

  /** PUT /settings/sso/users/:user_id/link: System-Admin consent for an existing account to link. */
  @Put('users/:user_id/link')
  async linkAllow(@Auth() auth: AuthContext, @Param('user_id') userId: string, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.linkAllow(auth, userId, body);
  }

  /** GET /settings/sso/users/:user_id/link: consent flags and current links of one account. */
  @Get('users/:user_id/link')
  async linkState(@Param('user_id') userId: string): Promise<Record<string, unknown>> {
    return this.svc.linkState(userId);
  }
}

/** The Microsoft 365 / Entra ID preset door (9633): GET and PUT /settings/m365-sso. */
@Controller('settings/m365-sso')
export class M365SsoController {
  constructor(private readonly svc: SsoService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<Record<string, unknown>> {
    const r = await this.svc.m365Get();
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Record<string, unknown>> {
    const r = await this.svc.m365Set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(Number(r.version ?? 0)));
    return r;
  }
}

/** Multiple SAML IdPs (9633): the SP half and the IdP list under Settings > Security > Identity. */
@Controller('settings/integrations/saml')
export class SamlAdminController {
  constructor(private readonly svc: SsoService) {}

  @Get()
  async overview(): Promise<Record<string, unknown>> {
    return this.svc.samlOverview();
  }

  @Put('sp')
  async setSp(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.samlSpSet(auth, ifMatch, body);
  }

  @Put('idps/:id')
  async saveIdp(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Param('id') id: string, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.samlIdpSave(auth, ifMatch, id, body);
  }

  /** POST /settings/integrations/saml/idps/:id/test-connection: test one IdP before activation (9634). */
  @Post('idps/:id/test-connection')
  async testIdp(@Auth() auth: AuthContext, @Param('id') id: string): Promise<Record<string, unknown>> {
    return this.svc.samlIdpTest(auth, id);
  }

  @Delete('idps/:id')
  async deleteIdp(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Param('id') id: string, @Body() body: unknown, @Query('reason') reason: string | undefined): Promise<Record<string, unknown>> {
    return this.svc.samlIdpDelete(auth, ifMatch, id,
      body && typeof body === 'object' && Object.keys(body as object).length > 0 ? body : { reason });
  }
}

/** The public SAML provider list and per-IdP login start (9633), beside the one auth/sso stack. */
@Controller('auth/saml')
export class SamlProvidersController {
  constructor(
    private readonly svc: SsoService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Get('providers')
  async providers(@Req() req: Request): Promise<Record<string, unknown>> {
    return this.svc.samlProviders(req.ip ?? null);
  }

  @Public()
  @Get('login/:id')
  async login(@Req() req: Request, @Param('id') id: string, @Query('redirect_after') redirectAfter: string | undefined, @Res() res: Response): Promise<void> {
    const after = safeRedirectAfter(redirectAfter);
    const { url, state } = await this.svc.samlLogin(req.ip ?? null, after, id);
    res.cookie(SAML_STATE_COOKIE, state, {
      httpOnly: true, secure: this.config.cookieSecure,
      sameSite: this.config.cookieSecure ? 'none' : 'lax', path: '/api', maxAge: 600_000,
    });
    res.redirect(url);
  }
}

/**
 * The SSO sign-in flow: OIDC login start + callback (Entra ID, PKCE), the LDAP login (search + bind or direct bind),
 * and SAML 2.0: login start (HTTP-Redirect AuthnRequest), SP metadata (public) and the ACS (HTTP-POST).
 */
@Controller('auth/sso')
export class SsoAuthController {
  constructor(
    private readonly svc: SsoService,
    private readonly sessions: SessionService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** GET /auth/sso/oidc/login: starts the Entra sign-in (the state lives in a 10-minute HttpOnly cookie). */
  @Public()
  @Get('oidc/login')
  async oidcLogin(@Req() req: Request, @Query('redirect_after') redirectAfter: string | undefined, @Query('login_hint') loginHint: string | undefined, @Res() res: Response): Promise<void> {
    const after = safeRedirectAfter(redirectAfter);
    const { url, state } = await this.svc.oidcLogin(req.ip ?? null, after, loginHint);
    res.cookie(SSO_STATE_COOKIE, state, {
      httpOnly: true, secure: this.config.cookieSecure, sameSite: 'lax', path: '/api', maxAge: 600_000,
    });
    res.redirect(url);
  }

  /** GET /auth/sso/oidc/callback: the Entra answer; signs the user in and returns them to the app. */
  @Public()
  @Get('oidc/callback')
  async oidcCallback(@Req() req: Request, @Query() query: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const r = await this.svc.oidcCallback(req.ip ?? null, req.header('user-agent'), req.id ?? '',
      { code: query.code, state: query.state, error: query.error }, parseCookie(req.headers.cookie, SSO_STATE_COOKIE));
    res.clearCookie(SSO_STATE_COOKIE, { httpOnly: true, sameSite: 'lax', path: '/api' });
    if (r.token) this.sessions.setCookie(res, r.token);
    res.redirect(r.redirect);
  }

  /** GET /auth/sso/oidc/logout: Entra front-channel logout (iss + sid); revokes that person's sessions. */
  @Public()
  @Get('oidc/logout')
  async oidcLogout(@Req() req: Request, @Query() query: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.svc.oidcFrontChannelLogout(req.ip ?? null, { iss: query.iss, sid: query.sid });
  }

  /** GET /auth/sso/oidc/rp-logout: RP-initiated OIDC single logout for the signed-in person.
   * The current local session is revoked and its cookie cleared on every path — OIDC off,
   * no stored OIDC identity, or the provider unreachable included — so this door never
   * leaves a live local session behind. */
  @Get('oidc/rp-logout')
  async oidcRpLogout(@Auth() auth: AuthContext, @Res() res: Response): Promise<void> {
    let url = '/login';
    try {
      url = (await this.svc.oidcRpLogout()).url;
    } catch { /* the plain signed-out redirect; the local revocation below still runs */ }
    await this.sessions.revoke(auth.session.id, auth.user.id, 'oidc_rp_logout');
    this.sessions.clearCookie(res);
    res.clearCookie(SSO_STATE_COOKIE, { httpOnly: true, sameSite: 'lax', path: '/api' });
    res.redirect(url);
  }

  /** GET /auth/sso/saml/logout: SP-initiated SAML single logout for the signed-in person.
   * Like the OIDC door, the current local session is revoked and its cookie cleared on
   * every path, so a missing SLO URL or identity never leaves a live local session. */
  @Get('saml/logout')
  async samlLogout(@Auth() auth: AuthContext, @Res() res: Response): Promise<void> {
    let url = '/login';
    try {
      url = (await this.svc.samlSpLogout()).url;
    } catch { /* the plain signed-out redirect; the local revocation below still runs */ }
    await this.sessions.revoke(auth.session.id, auth.user.id, 'saml_sp_logout');
    this.sessions.clearCookie(res);
    res.clearCookie(SSO_STATE_COOKIE, { httpOnly: true, sameSite: 'lax', path: '/api' });
    res.redirect(url);
  }

  /** POST /auth/sso/saml/slo: IdP-initiated SAML single logout (signed LogoutRequest form post). */
  @Public()
  @Post('saml/slo')
  @Header('Content-Type', 'text/html; charset=utf-8')
  async samlSlo(@Req() req: Request, @Body() body: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const r = await this.svc.samlSlo(req.ip ?? null, { SAMLRequest: body?.SAMLRequest, RelayState: body?.RelayState });
    res.clearCookie(SSO_STATE_COOKIE, { httpOnly: true, sameSite: 'lax', path: '/api' });
    res.send(r.html);
  }

  /** POST /auth/sso/ldap/login: directory user name + password; the same session cookie as the OIDC callback. */
  @Public()
  @Post('ldap/login')
  async ldapLogin(@Req() req: Request, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Record<string, unknown>> {
    const r = await this.svc.ldapLogin(req.ip ?? null, req.header('user-agent'), req.id ?? '', body);
    this.sessions.setCookie(res, r.token);
    return r.body;
  }

  /** GET /auth/sso/saml/login: starts SAML sign-in (the AuthnRequest id lives in a 10-minute HttpOnly cookie). */
  @Public()
  @Get('saml/login')
  async samlLogin(@Req() req: Request, @Query('redirect_after') redirectAfter: string | undefined, @Res() res: Response): Promise<void> {
    const after = safeRedirectAfter(redirectAfter);
    const { url, state } = await this.svc.samlLogin(req.ip ?? null, after);
    res.cookie(SAML_STATE_COOKIE, state, {
      httpOnly: true, secure: this.config.cookieSecure,
      sameSite: this.config.cookieSecure ? 'none' : 'lax', path: '/api', maxAge: 600_000,
    });
    res.redirect(url);
  }

  /** GET /auth/sso/saml/metadata: the SP metadata the IdP needs for the app registration. */
  @Public()
  @Get('saml/metadata')
  @Header('Content-Type', 'application/xml')
  @Header('Cache-Control', 'public, max-age=300')
  samlMetadata(@Req() req: Request): Promise<string> {
    return this.svc.samlMetadata(req.ip ?? null);
  }

  /** POST /auth/sso/saml/acs: the IdP answer (form post); signs the user in and returns them to the app. */
  @Public()
  @Post('saml/acs')
  async samlAcs(@Req() req: Request, @Body() body: Record<string, unknown>, @Res() res: Response): Promise<void> {
    const r = await this.svc.samlAcs(req.ip ?? null, req.header('user-agent'), req.id ?? '',
      { SAMLResponse: body?.SAMLResponse, RelayState: body?.RelayState }, parseCookie(req.headers.cookie, SAML_STATE_COOKIE));
    res.clearCookie(SAML_STATE_COOKIE, { httpOnly: true, secure: this.config.cookieSecure, sameSite: this.config.cookieSecure ? 'none' : 'lax', path: '/api' });
    if (r.token) this.sessions.setCookie(res, r.token);
    res.redirect(r.redirect);
  }
}
