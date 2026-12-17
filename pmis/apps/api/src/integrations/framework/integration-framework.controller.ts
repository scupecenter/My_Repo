import { Body, Controller, Get, Header, Param, Post, Put } from '@nestjs/common';
import { Public } from '../../auth/decorators';
import { IntegrationFrameworkService } from './integration-framework.service';

/**
 * Generic Connect framework (migration 12410): Settings > Integrations >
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
  test(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.test(key, body);
  }

  @Post(':key/rotate-secret')
  rotate(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.rotate(key, body);
  }

  @Post(':key/oauth/start')
  oauthStart(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.oauthStart(key, body);
  }

  @Post(':key/oauth/refresh')
  oauthRefresh(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.oauthRefresh(key, body);
  }
}

@Controller('integrations/oauth')
export class IntegrationOAuthCallbackController {
  constructor(private readonly svc: IntegrationFrameworkService) {}

  @Public()
  @Post('callback')
  callback(@Body() body: unknown) {
    return this.svc.oauthCallback(body);
  }
}
