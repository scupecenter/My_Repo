import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { SsoService, SsoSettingsDto } from '../sso/sso.service';

// Settings doors of the one SSO stack (9632/9633), confined under settings/
// like every settings controller; routes, permissions and the SsoService
// implementation in ../sso are unchanged.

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

  @HttpCode(200)
  @Post('test-connection')
  async testConnection(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.testConnection(auth, body);
  }

  /** GET /settings/sso/aaa: RADIUS/TACACS+ configuration (package 57), secret never returned. */
  @Get('aaa')
  aaaConfig(): Promise<Record<string, unknown>> {
    return this.svc.aaaConfig();
  }

  @Put('aaa')
  saveAaa(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.saveAaa(auth, body);
  }

  @HttpCode(200)
  @Post('aaa/test')
  testAaa(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.testAaa(auth, body);
  }

  @Delete('aaa')
  deleteAaa(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.deleteAaa(auth, body);
  }

  /** GET /settings/sso/catalogue: central catalogue tab 3, report + mobile (10/57). */
  @Get('catalogue')
  catalogue(): Promise<Record<string, unknown>> {
    return this.svc.catalogue();
  }

  @HttpCode(200)
  @Post('inbound')
  inbound(@Auth() auth: AuthContext, @Body() body: unknown): Promise<Record<string, unknown>> {
    return this.svc.inboundApply(auth, body);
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
  @HttpCode(200)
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
