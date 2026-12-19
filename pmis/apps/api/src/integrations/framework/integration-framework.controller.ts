import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../../auth/decorators';
import { IntegrationFrameworkService } from './integration-framework.service';

/**
 * Generic Connect framework (migration 9991): Settings > Integrations >
 * Connections. System Admin data entry + activation only; the database doors
 * enforce admin.settings, forced RLS and audit. The OAuth callback is the
 * one public route: single-use hashed state is its proof.
 */
@Controller('settings/integrations/connections')
export class IntegrationFrameworkController {
  constructor(private readonly svc: IntegrationFrameworkService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.svc.list();
  }

  @Put()
  save(@Body() body: unknown) {
    return this.svc.save(body);
  }

  @Get(':key/events')
  @Header('Cache-Control', 'no-store')
  events(@Param('key') key: string) {
    return this.svc.events(key);
  }

  @Post(':key/test')
  @HttpCode(200)
  test(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.test(key, body);
  }

  @Post(':key/preview')
  @HttpCode(200)
  preview(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.preview(key, body);
  }

  @Post(':key/rotate-secret')
  @HttpCode(200)
  rotate(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.rotate(key, body);
  }

  @Post(':key/clear-secret')
  @HttpCode(200)
  clearSecret(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.clearSecret(key, body);
  }

  @Post(':key/delete')
  @HttpCode(200)
  deleteConnection(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.deleteConnection(key, body);
  }

  @Post(':key/disable')
  @HttpCode(200)
  disable(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.disable(key, body);
  }

  @Post(':key/oauth/start')
  @HttpCode(200)
  oauthStart(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.oauthStart(key, body);
  }

  @Post(':key/oauth/refresh')
  @HttpCode(200)
  oauthRefresh(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.oauthRefresh(key, body);
  }
}

@Controller('integrations/oauth')
export class IntegrationOAuthCallbackController {
  constructor(private readonly svc: IntegrationFrameworkService) {}

  @Public()
  @Post('callback')
  @HttpCode(200)
  callback(@Body() body: unknown) {
    return this.svc.oauthCallback(body);
  }

  /**
   * Provider browser redirect (GET ?code&state): same single-use state proof,
   * then a fixed in-app redirect. The destination is never taken from the
   * query (no open redirect) and carries no code, state or secret.
   */
  @Public()
  @Get('callback')
  @Header('Cache-Control', 'no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async callbackGet(@Query() query: unknown, @Res() res: Response): Promise<void> {
    const connected = await this.svc.oauthCallbackRedirect(query);
    res.redirect(303, `/admin/settings/security/integrations?oauth=${connected ? 'connected' : 'failed'}`);
  }
}
