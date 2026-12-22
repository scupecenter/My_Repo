import { Body, Controller, Get, Header, HttpCode, Param, Post, Put } from '@nestjs/common';
import { IntegrationFrameworkService } from '../integrations/framework/integration-framework.service';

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

  @Get('templates')
  @Header('Cache-Control', 'no-store')
  templates() {
    return this.svc.templates();
  }

  @Get('subscriptions')
  @Header('Cache-Control', 'no-store')
  subscriptions() {
    return this.svc.subscriptions();
  }

  @Post('expiry-check')
  @HttpCode(200)
  expiryCheck(@Body() body: unknown) {
    return this.svc.expiryCheck(body);
  }

  @Post(':key/apply-template')
  @HttpCode(200)
  applyTemplate(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.applyTemplate(key, body);
  }

  @Get(':key/health')
  @Header('Cache-Control', 'no-store')
  health(@Param('key') key: string) {
    return this.svc.health(key);
  }

  @Post(':key/smoke')
  @HttpCode(200)
  smoke(@Param('key') key: string, @Body() body: unknown) {
    return this.svc.smoke(key, body);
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

