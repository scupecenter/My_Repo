import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from './decorators';
import { SamlService } from './saml.service';

/**
 * FT-03 (migration 4264): SAML 2.0 single sign-on. Admin routes under /settings/integrations/saml; the public
 * sign-in flow under /auth/saml (providers, metadata, login redirect, ACS). The ACS is a browser POST from the IdP:
 * it sets the session cookie and redirects to the app root. The web sign-in page reads the providers list and links
 * to the login redirect; that page wiring is a follow-up, not this PR.
 */
@Controller()
export class SamlController {
  constructor(private readonly saml: SamlService) {}

  /** The SP row plus every IdP, for Settings > Integrations > SAML. */
  @Get('settings/integrations/saml')
  @Header('Cache-Control', 'no-store')
  overview() {
    return this.saml.overview();
  }

  /** The service-provider row (entity id, ACS URL, enabled). */
  @Put('settings/integrations/saml/sp')
  setSp(@Req() req: Request, @Body() body: unknown) {
    return this.saml.setSp(req.header('if-match'), body);
  }

  /** Creates an IdP (no id) or saves one (with id). */
  @Put('settings/integrations/saml/idps/:id')
  saveIdp(@Param('id') id: string, @Req() req: Request, @Body() body: unknown) {
    return this.saml.saveIdp(id === 'new' ? undefined : id, req.header('if-match'), body);
  }

  /** An admin allows (or takes back) the first SAML link of one existing account. */
  @Put('settings/integrations/saml/users/:id/link')
  allowLink(@Param('id') id: string, @Body() body: unknown) {
    return this.saml.allowLink(id, body);
  }

  /** Deletes an IdP (refused while accounts link to it). */
  @Delete('settings/integrations/saml/idps/:id')
  deleteIdp(@Param('id') id: string, @Body() body: unknown) {
    return this.saml.deleteIdp(id, body);
  }

  /** The enabled IdPs for the sign-in page (public; labels only). */
  @Public()
  @Get('auth/saml/providers')
  @Header('Cache-Control', 'no-store')
  providers() {
    return this.saml.publicProviders();
  }

  /** The SP metadata document (public). */
  @Public()
  @Get('auth/saml/metadata')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Type', 'application/xml; charset=utf-8')
  async metadata(@Res() res: Response): Promise<void> {
    res.send(await this.saml.metadata());
  }

  /** Starts a SAML sign-in at one IdP (public; 302 to the IdP with the AuthnRequest). */
  @Public()
  @Get('auth/saml/login/:id')
  async login(@Param('id') id: string, @Res() res: Response): Promise<void> {
    res.redirect(302, await this.saml.loginUrl(id));
  }

  /**
   * The Assertion Consumer Service (public; the IdP POSTs the Response as a form field). Sets the session cookie
   * and redirects to the app root. A failed assertion answers the same 401 as local sign-in.
   */
  @Public()
  @Post('auth/saml/acs')
  @HttpCode(302)
  async acs(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown>): Promise<void> {
    // The form body only: a SAMLResponse in the query string is never read.
    const r = await this.saml.acs(body ?? {}, req.ip ?? null, req.header('user-agent'), req.id ?? '');
    this.saml.setSessionCookie(res, r.token);
    res.redirect(302, '/');
  }
}
